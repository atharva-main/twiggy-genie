//! Restaurant search and menu retrieval use cases.

use std::sync::Arc;

use serde::Serialize;

use crate::application::ports::CatalogRepository;
use crate::domain::catalog::{
    Dish, DishSearchFilter, DishSearchResult, MenuFilter, RestaurantSearchFilter, RestaurantSummary,
};
use crate::domain::errors::DomainError;
use crate::domain::rules::{dish_block_reasons, estimate_eta_minutes, haversine_km};
use crate::domain::user::{User, normalize_allergens, resolve_city};

const DEFAULT_LIMIT: i64 = 20;
const MAX_LIMIT: i64 = 100;

#[derive(Debug, Clone, Serialize)]
pub struct MenuDishView {
    #[serde(flatten)]
    pub dish: Dish,
    pub compatible_with_profile: bool,
    pub blocked_reasons: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MenuResponse {
    pub restaurant: RestaurantSummary,
    pub dishes: Vec<MenuDishView>,
}

#[derive(Clone)]
pub struct CatalogService {
    catalog: Arc<dyn CatalogRepository>,
}

impl CatalogService {
    pub fn new(catalog: Arc<dyn CatalogRepository>) -> Self {
        Self { catalog }
    }

    pub async fn search_restaurants(
        &self,
        mut filter: RestaurantSearchFilter,
        user: Option<&User>,
    ) -> Result<Vec<RestaurantSummary>, DomainError> {
        if let Some(ref city_raw) = filter.city {
            filter.city = Some(resolve_city(city_raw)?.name.to_string());
        }
        if let Some(ref q) = filter.query {
            let trimmed = q.trim();
            filter.query = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            };
        }
        if let Some(ref cuisine) = filter.cuisine {
            let trimmed = cuisine.trim();
            filter.cuisine = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            };
        }
        if let Some(rating) = filter.min_rating
            && !(0.0..=5.0).contains(&rating)
        {
            return Err(DomainError::bad_request(
                "INVALID_INPUT",
                "min_rating must be between 0 and 5.",
                None,
            ));
        }
        if let Some(band) = filter.max_price_band
            && !(1..=4).contains(&band)
        {
            return Err(DomainError::bad_request(
                "INVALID_INPUT",
                "max_price_band must be between 1 and 4.",
                None,
            ));
        }
        if let Some(max_eta) = filter.max_eta_minutes
            && max_eta <= 0
        {
            return Err(DomainError::bad_request(
                "INVALID_INPUT",
                "max_eta_minutes must be positive.",
                None,
            ));
        }
        if filter.offset < 0 {
            return Err(DomainError::bad_request(
                "INVALID_INPUT",
                "offset must be >= 0.",
                None,
            ));
        }

        let sort_mode = match filter
            .sort
            .as_deref()
            .map(|s| s.trim().to_ascii_lowercase())
        {
            None => "rating",
            Some(s) if s.is_empty() || s == "rating" => "rating",
            Some(s) if s == "distance" => "distance",
            Some(s) if s == "eta" => "eta",
            Some(other) => {
                return Err(DomainError::bad_request(
                    "INVALID_INPUT",
                    format!("Invalid sort '{other}'. Expected one of: rating, distance, eta."),
                    None,
                ));
            }
        };

        let requested_limit = if filter.limit <= 0 {
            DEFAULT_LIMIT
        } else {
            filter.limit.min(MAX_LIMIT)
        };
        let requested_offset = filter.offset;

        // If filtering by ETA or sorting by distance/ETA in memory after computing Haversine
        // distance, fetch the bounded candidate slice so ordering stays accurate across pages.
        let coords = resolve_reference_coords(user, filter.city.as_deref());
        let needs_in_memory_pass =
            (filter.max_eta_minutes.is_some() || sort_mode != "rating") && coords.is_some();
        if needs_in_memory_pass {
            filter.limit = 500;
            filter.offset = 0;
        } else {
            filter.limit = requested_limit;
            filter.offset = requested_offset;
        }

        let rows = self.catalog.search_restaurants(&filter).await?;
        let mut results: Vec<RestaurantSummary> = rows
            .into_iter()
            .map(|r| {
                let (distance_km, eta_minutes) = match coords {
                    Some((lat, lng)) => {
                        let d = haversine_km(lat, lng, r.lat, r.lng);
                        let eta = estimate_eta_minutes(r.avg_prep_minutes, d);
                        (Some(d), Some(eta))
                    }
                    None => (None, None),
                };
                RestaurantSummary {
                    id: r.id,
                    name: r.name,
                    city: r.city,
                    cuisine: r.cuisine,
                    description: r.description,
                    lat: r.lat,
                    lng: r.lng,
                    rating: r.rating,
                    open_hours: r.open_hours,
                    is_open: r.is_open,
                    price_band: r.price_band,
                    min_price_inr: r.min_price_inr,
                    max_price_inr: r.max_price_inr,
                    avg_price_inr: r.avg_price_inr,
                    image_key: r.image_key,
                    distance_km,
                    eta_minutes,
                }
            })
            .collect();

        if let Some(max_eta) = filter.max_eta_minutes
            && coords.is_some()
        {
            results.retain(|r| r.eta_minutes.is_some_and(|eta| eta <= max_eta));
        }

        if needs_in_memory_pass {
            match sort_mode {
                "distance" => results.sort_by(|a, b| {
                    b.is_open
                        .cmp(&a.is_open)
                        .then_with(|| {
                            a.distance_km
                                .unwrap_or(f64::INFINITY)
                                .total_cmp(&b.distance_km.unwrap_or(f64::INFINITY))
                        })
                        .then_with(|| b.rating.total_cmp(&a.rating))
                }),
                "eta" => results.sort_by(|a, b| {
                    b.is_open
                        .cmp(&a.is_open)
                        .then_with(|| {
                            a.eta_minutes
                                .unwrap_or(i32::MAX)
                                .cmp(&b.eta_minutes.unwrap_or(i32::MAX))
                        })
                        .then_with(|| b.rating.total_cmp(&a.rating))
                }),
                _ => results.sort_by(|a, b| {
                    b.is_open
                        .cmp(&a.is_open)
                        .then_with(|| {
                            a.eta_minutes
                                .unwrap_or(i32::MAX)
                                .cmp(&b.eta_minutes.unwrap_or(i32::MAX))
                        })
                        .then_with(|| b.rating.total_cmp(&a.rating))
                }),
            }
            let start = usize::try_from(requested_offset).unwrap_or(usize::MAX);
            let take = usize::try_from(requested_limit).unwrap_or(DEFAULT_LIMIT as usize);
            results = results.into_iter().skip(start).take(take).collect();
        }

        Ok(results)
    }

    pub async fn get_restaurant(
        &self,
        restaurant_id: &str,
        user: Option<&User>,
    ) -> Result<RestaurantSummary, DomainError> {
        let r = self
            .catalog
            .get_restaurant(restaurant_id.trim())
            .await?
            .ok_or_else(|| {
                DomainError::not_found(
                    "RESTAURANT_NOT_FOUND",
                    format!("Restaurant '{restaurant_id}' not found."),
                )
            })?;
        let coords = resolve_reference_coords(user, Some(&r.city));
        let (distance_km, eta_minutes) = match coords {
            Some((lat, lng)) => {
                let d = haversine_km(lat, lng, r.lat, r.lng);
                (Some(d), Some(estimate_eta_minutes(r.avg_prep_minutes, d)))
            }
            None => (None, None),
        };
        Ok(RestaurantSummary {
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            lat: r.lat,
            lng: r.lng,
            rating: r.rating,
            open_hours: r.open_hours,
            is_open: r.is_open,
            price_band: r.price_band,
            min_price_inr: r.min_price_inr,
            max_price_inr: r.max_price_inr,
            avg_price_inr: r.avg_price_inr,
            image_key: r.image_key,
            distance_km,
            eta_minutes,
        })
    }

    pub async fn get_menu(
        &self,
        restaurant_id: &str,
        filter: &MenuFilter,
        user: Option<&User>,
    ) -> Result<MenuResponse, DomainError> {
        if let Some(max_price) = filter.max_price
            && max_price <= 0
        {
            return Err(DomainError::bad_request(
                "INVALID_INPUT",
                "max_price must be positive.",
                None,
            ));
        }
        if let (Some(min_s), Some(max_s)) = (filter.min_spice, filter.max_spice)
            && min_s > max_s
        {
            return Err(DomainError::bad_request(
                "INVALID_INPUT",
                "min_spice cannot exceed max_spice.",
                None,
            ));
        }

        let restaurant = self.get_restaurant(restaurant_id, user).await?;
        let (diet, mut allergens) = match user {
            Some(u) => (Some(u.diet), u.allergens.clone()),
            None => (None, Vec::new()),
        };
        let extra_allergens = normalize_allergens(&filter.exclude_allergens);
        let mut normalized_filter = filter.clone();
        normalized_filter.exclude_allergens = extra_allergens.clone();
        if filter.safe_only {
            for a in extra_allergens {
                if !allergens.contains(&a) {
                    allergens.push(a);
                }
            }
        }

        let dishes = self
            .catalog
            .get_menu(&restaurant.id, &normalized_filter, diet, &allergens)
            .await?;

        let dish_views = dishes
            .into_iter()
            .map(|dish| {
                let blocked_reasons = match user {
                    Some(u) => dish_block_reasons(&dish, u.diet, &u.allergens),
                    None => {
                        if dish.is_available {
                            Vec::new()
                        } else {
                            vec!["UNAVAILABLE".to_string()]
                        }
                    }
                };
                let compatible_with_profile = blocked_reasons.is_empty();
                MenuDishView {
                    dish,
                    compatible_with_profile,
                    blocked_reasons,
                }
            })
            .collect();

        Ok(MenuResponse {
            restaurant,
            dishes: dish_views,
        })
    }

    /// Searches dishes across restaurants in a single query with diet, allergen, spice, price, and ETA filtering.
    pub async fn search_dishes(
        &self,
        mut filter: DishSearchFilter,
        user: Option<&User>,
    ) -> Result<Vec<DishSearchResult>, DomainError> {
        if let Some(ref city_raw) = filter.city {
            let trimmed = city_raw.trim();
            filter.city = if trimmed.is_empty() {
                None
            } else {
                Some(resolve_city(trimmed)?.name.to_string())
            };
        }
        if let Some(ref cuisine) = filter.cuisine {
            let trimmed = cuisine.trim();
            filter.cuisine = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            };
        }
        if let Some(ref q) = filter.query {
            let trimmed = q.trim();
            filter.query = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            };
        }
        if let Some(max_price) = filter.max_price
            && max_price <= 0
        {
            return Err(DomainError::bad_request(
                "INVALID_INPUT",
                "max_price must be positive.",
                None,
            ));
        }
        if let (Some(min_s), Some(max_s)) = (filter.min_spice, filter.max_spice)
            && min_s > max_s
        {
            return Err(DomainError::bad_request(
                "INVALID_INPUT",
                "min_spice cannot exceed max_spice.",
                None,
            ));
        }
        if let Some(max_eta) = filter.max_eta_minutes
            && max_eta <= 0
        {
            return Err(DomainError::bad_request(
                "INVALID_INPUT",
                "max_eta_minutes must be positive.",
                None,
            ));
        }
        if filter.offset < 0 {
            return Err(DomainError::bad_request(
                "INVALID_INPUT",
                "offset must be >= 0.",
                None,
            ));
        }

        let requested_limit = if filter.limit <= 0 {
            15
        } else {
            filter.limit.min(50)
        };
        let requested_offset = filter.offset;

        let mut excluded_allergens = normalize_allergens(&filter.exclude_allergens);
        let diet = user.map(|u| u.diet);
        if filter.safe_only
            && let Some(u) = user
        {
            for a in &u.allergens {
                if !excluded_allergens.contains(a) {
                    excluded_allergens.push(a.clone());
                }
            }
        }

        let coords = resolve_reference_coords(user, filter.city.as_deref());
        let needs_eta_filter = filter.max_eta_minutes.is_some() && coords.is_some();
        if needs_eta_filter {
            filter.limit = 500;
            filter.offset = 0;
        } else {
            filter.limit = requested_limit;
            filter.offset = requested_offset;
        }

        let rows = self
            .catalog
            .search_dishes(&filter, diet, &excluded_allergens)
            .await?;

        let mut results: Vec<DishSearchResult> = rows
            .into_iter()
            .map(|row| {
                let (distance_km, eta_minutes) = match coords {
                    Some((lat, lng)) => {
                        let d = haversine_km(lat, lng, row.restaurant_lat, row.restaurant_lng);
                        let eta = estimate_eta_minutes(i32::from(row.dish.prep_minutes), d);
                        (Some(d), Some(eta))
                    }
                    None => (None, None),
                };
                let blocked_reasons = match user {
                    Some(u) => dish_block_reasons(&row.dish, u.diet, &u.allergens),
                    None => {
                        if row.dish.is_available {
                            Vec::new()
                        } else {
                            vec!["UNAVAILABLE".to_string()]
                        }
                    }
                };
                let compatible_with_profile = blocked_reasons.is_empty();
                DishSearchResult {
                    dish: row.dish,
                    restaurant_name: row.restaurant_name,
                    restaurant_city: row.restaurant_city,
                    restaurant_cuisine: row.restaurant_cuisine,
                    restaurant_is_open: row.restaurant_is_open,
                    restaurant_rating: row.restaurant_rating,
                    distance_km,
                    eta_minutes,
                    compatible_with_profile,
                    blocked_reasons,
                }
            })
            .collect();

        if let Some(max_eta) = filter.max_eta_minutes
            && coords.is_some()
        {
            results.retain(|d| d.eta_minutes.is_some_and(|eta| eta <= max_eta));
            results.sort_by(|a, b| {
                a.eta_minutes
                    .cmp(&b.eta_minutes)
                    .then_with(|| b.dish.rating.total_cmp(&a.dish.rating))
            });
            let start = usize::try_from(requested_offset).unwrap_or(usize::MAX);
            let take = usize::try_from(requested_limit).unwrap_or(15);
            results = results.into_iter().skip(start).take(take).collect();
        }

        Ok(results)
    }
}

fn resolve_reference_coords(user: Option<&User>, city_hint: Option<&str>) -> Option<(f64, f64)> {
    if let Some(u) = user {
        return Some((u.lat, u.lng));
    }
    city_hint
        .and_then(|c| resolve_city(c).ok())
        .map(|info| (info.lat, info.lng))
}

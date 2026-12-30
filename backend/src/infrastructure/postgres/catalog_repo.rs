//! PostgreSQL implementation of `CatalogRepository`.

use std::sync::Arc;
use std::time::Instant;

use async_trait::async_trait;
use sqlx::postgres::PgRow;
use sqlx::{PgPool, Postgres, QueryBuilder, Row};

use crate::application::ports::CatalogRepository;
use crate::domain::catalog::{
    Dish, DishSearchFilter, DishSearchRow, MenuFilter, Restaurant, RestaurantSearchFilter, VegType,
};
use crate::domain::errors::DomainError;
use crate::domain::user::Diet;
use crate::infrastructure::metrics::Metrics;
use crate::infrastructure::postgres::map_db_error;

pub struct PgCatalogRepository {
    pool: PgPool,
    metrics: Arc<Metrics>,
}

impl PgCatalogRepository {
    pub fn new(pool: PgPool, metrics: Arc<Metrics>) -> Self {
        Self { pool, metrics }
    }
}

#[async_trait]
impl CatalogRepository for PgCatalogRepository {
    async fn search_restaurants(
        &self,
        filter: &RestaurantSearchFilter,
    ) -> Result<Vec<Restaurant>, DomainError> {
        let start = Instant::now();
        let mut qb: QueryBuilder<Postgres> = QueryBuilder::new(
            "SELECT r.id, r.name, r.city, r.cuisine, r.description, r.lat, r.lng, \
                    r.rating::float8 AS rating, r.open_hours, r.is_open, r.price_band, r.image_key, \
                    COALESCE(ROUND(AVG(d.prep_minutes))::int4, 15) AS avg_prep_minutes, \
                    MIN(d.price)::int4 AS min_price_inr, \
                    MAX(d.price)::int4 AS max_price_inr, \
                    ROUND(AVG(d.price))::int4 AS avg_price_inr \
             FROM restaurants r \
             LEFT JOIN dishes d ON d.restaurant_id = r.id AND d.is_available = TRUE \
             WHERE 1 = 1",
        );

        if let Some(ref city) = filter.city {
            qb.push(" AND LOWER(r.city) = LOWER(");
            qb.push_bind(city);
            qb.push(")");
        }
        if let Some(ref cuisine) = filter.cuisine {
            qb.push(" AND LOWER(r.cuisine) = LOWER(");
            qb.push_bind(cuisine);
            qb.push(")");
        }
        if filter.open_only {
            qb.push(" AND r.is_open = TRUE");
        }
        if let Some(min_rating) = filter.min_rating {
            qb.push(" AND r.rating >= ");
            qb.push_bind(min_rating);
        }
        if let Some(max_band) = filter.max_price_band {
            qb.push(" AND r.price_band <= ");
            qb.push_bind(max_band);
        }
        if let Some(ref q) = filter.query {
            let pattern = format!("%{}%", escape_like(q));
            qb.push(" AND (r.name ILIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" ESCAPE '\\' OR r.cuisine ILIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" ESCAPE '\\' OR EXISTS (SELECT 1 FROM dishes dq WHERE dq.restaurant_id = r.id AND dq.is_available = TRUE AND dq.name ILIKE ");
            qb.push_bind(pattern);
            qb.push(" ESCAPE '\\'))");
        }
        if filter.veg_only {
            qb.push(
                " AND EXISTS (SELECT 1 FROM dishes dv WHERE dv.restaurant_id = r.id AND dv.is_available = TRUE AND dv.veg_type = 'veg')",
            );
        }

        qb.push(" GROUP BY r.id ORDER BY r.is_open DESC, r.rating DESC, r.id ASC LIMIT ");
        qb.push_bind(filter.limit);
        qb.push(" OFFSET ");
        qb.push_bind(filter.offset);

        let rows = qb
            .build()
            .fetch_all(&self.pool)
            .await
            .map_err(|e| map_db_error(e, "search_restaurants"))?;
        self.metrics
            .observe_db("catalog_search_restaurants", start.elapsed());

        Ok(rows.iter().map(row_to_restaurant).collect())
    }

    async fn get_restaurant(&self, restaurant_id: &str) -> Result<Option<Restaurant>, DomainError> {
        let start = Instant::now();
        let row = sqlx::query(
            "SELECT r.id, r.name, r.city, r.cuisine, r.description, r.lat, r.lng, \
                    r.rating::float8 AS rating, r.open_hours, r.is_open, r.price_band, r.image_key, \
                    COALESCE(ROUND(AVG(d.prep_minutes))::int4, 15) AS avg_prep_minutes, \
                    MIN(d.price)::int4 AS min_price_inr, \
                    MAX(d.price)::int4 AS max_price_inr, \
                    ROUND(AVG(d.price))::int4 AS avg_price_inr \
             FROM restaurants r \
             LEFT JOIN dishes d ON d.restaurant_id = r.id AND d.is_available = TRUE \
             WHERE r.id = $1 \
             GROUP BY r.id",
        )
        .bind(restaurant_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| map_db_error(e, "get_restaurant"))?;
        self.metrics
            .observe_db("catalog_get_restaurant", start.elapsed());

        Ok(row.as_ref().map(row_to_restaurant))
    }

    async fn get_menu(
        &self,
        restaurant_id: &str,
        filter: &MenuFilter,
        user_diet: Option<Diet>,
        user_allergens: &[String],
    ) -> Result<Vec<Dish>, DomainError> {
        let start = Instant::now();
        let mut qb: QueryBuilder<Postgres> = QueryBuilder::new(
            "SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level, \
                    allergens, price, prep_minutes, rating::float8 AS rating, is_available, image_key \
             FROM dishes \
             WHERE restaurant_id = ",
        );
        qb.push_bind(restaurant_id);

        if let Some(max_price) = filter.max_price {
            qb.push(" AND price <= ");
            qb.push_bind(max_price);
        }
        if let Some(min_spice) = filter.min_spice {
            qb.push(" AND spice_level >= ");
            qb.push_bind(min_spice);
        }
        if let Some(max_spice) = filter.max_spice {
            qb.push(" AND spice_level <= ");
            qb.push_bind(max_spice);
        }
        if filter.jain_only {
            qb.push(" AND jain_friendly = TRUE AND veg_type = 'veg'");
        }
        if filter.veg_only {
            qb.push(" AND veg_type = 'veg'");
        }
        if filter.safe_only {
            qb.push(" AND is_available = TRUE");
            if let Some(diet) = user_diet {
                match diet {
                    Diet::Veg => {
                        qb.push(" AND veg_type = 'veg'");
                    }
                    Diet::Jain => {
                        qb.push(" AND veg_type = 'veg' AND jain_friendly = TRUE");
                    }
                    Diet::Eggetarian => {
                        qb.push(" AND veg_type IN ('veg', 'egg')");
                    }
                    Diet::Nonveg => {}
                }
            }
            if !user_allergens.is_empty() {
                qb.push(" AND NOT (allergens && ");
                qb.push_bind(user_allergens);
                qb.push("::text[])");
            }
        }
        if !filter.exclude_allergens.is_empty() {
            qb.push(" AND NOT (allergens && ");
            qb.push_bind(&filter.exclude_allergens);
            qb.push("::text[])");
        }

        qb.push(" ORDER BY rating DESC, price ASC, id ASC");

        let rows = qb
            .build()
            .fetch_all(&self.pool)
            .await
            .map_err(|e| map_db_error(e, "get_menu"))?;
        self.metrics.observe_db("catalog_get_menu", start.elapsed());

        rows.iter().map(row_to_dish).collect()
    }

    async fn search_dishes(
        &self,
        filter: &DishSearchFilter,
        user_diet: Option<Diet>,
        excluded_allergens: &[String],
    ) -> Result<Vec<DishSearchRow>, DomainError> {
        let start = Instant::now();
        let mut qb: QueryBuilder<Postgres> = QueryBuilder::new(
            "SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level, \
                    d.allergens, d.price, d.prep_minutes, d.rating::float8 AS rating, d.is_available, d.image_key, \
                    r.name AS r_name, r.city AS r_city, r.cuisine AS r_cuisine, \
                    r.is_open AS r_is_open, r.rating::float8 AS r_rating, \
                    r.lat AS r_lat, r.lng AS r_lng \
             FROM dishes d \
             JOIN restaurants r ON r.id = d.restaurant_id \
             WHERE d.is_available = TRUE",
        );

        if let Some(ref city) = filter.city {
            qb.push(" AND LOWER(r.city) = LOWER(");
            qb.push_bind(city);
            qb.push(")");
        }
        if let Some(ref cuisine) = filter.cuisine {
            qb.push(" AND LOWER(r.cuisine) = LOWER(");
            qb.push_bind(cuisine);
            qb.push(")");
        }
        if filter.open_only {
            qb.push(" AND r.is_open = TRUE");
        }
        if let Some(ref q) = filter.query {
            let pattern = format!("%{}%", escape_like(q));
            qb.push(" AND (d.name ILIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" ESCAPE '\\' OR r.cuisine ILIKE ");
            qb.push_bind(pattern);
            qb.push(" ESCAPE '\\')");
        }
        if let Some(max_price) = filter.max_price {
            qb.push(" AND d.price <= ");
            qb.push_bind(max_price);
        }
        if let Some(min_spice) = filter.min_spice {
            qb.push(" AND d.spice_level >= ");
            qb.push_bind(min_spice);
        }
        if let Some(max_spice) = filter.max_spice {
            qb.push(" AND d.spice_level <= ");
            qb.push_bind(max_spice);
        }
        if filter.jain_only {
            qb.push(" AND d.jain_friendly = TRUE AND d.veg_type = 'veg'");
        }
        if filter.veg_only {
            qb.push(" AND d.veg_type = 'veg'");
        }
        if filter.safe_only
            && let Some(diet) = user_diet
        {
            match diet {
                Diet::Veg => {
                    qb.push(" AND d.veg_type = 'veg'");
                }
                Diet::Jain => {
                    qb.push(" AND d.veg_type = 'veg' AND d.jain_friendly = TRUE");
                }
                Diet::Eggetarian => {
                    qb.push(" AND d.veg_type IN ('veg', 'egg')");
                }
                Diet::Nonveg => {}
            }
        }
        if !excluded_allergens.is_empty() {
            qb.push(" AND NOT (d.allergens && ");
            qb.push_bind(excluded_allergens);
            qb.push("::text[])");
        }

        qb.push(" ORDER BY r.is_open DESC, d.rating DESC, d.price ASC, d.id ASC LIMIT ");
        qb.push_bind(filter.limit);
        qb.push(" OFFSET ");
        qb.push_bind(filter.offset);

        let rows = qb
            .build()
            .fetch_all(&self.pool)
            .await
            .map_err(|e| map_db_error(e, "search_dishes"))?;
        self.metrics
            .observe_db("catalog_search_dishes", start.elapsed());

        let mut out = Vec::with_capacity(rows.len());
        for row in &rows {
            out.push(DishSearchRow {
                dish: row_to_dish(row)?,
                restaurant_name: row.get("r_name"),
                restaurant_city: row.get("r_city"),
                restaurant_cuisine: row.get("r_cuisine"),
                restaurant_is_open: row.get("r_is_open"),
                restaurant_rating: row.get("r_rating"),
                restaurant_lat: row.get("r_lat"),
                restaurant_lng: row.get("r_lng"),
            });
        }
        Ok(out)
    }
}

fn row_to_restaurant(row: &PgRow) -> Restaurant {
    Restaurant {
        id: row.get("id"),
        name: row.get("name"),
        city: row.get("city"),
        cuisine: row.get("cuisine"),
        description: row.get("description"),
        lat: row.get("lat"),
        lng: row.get("lng"),
        rating: row.get("rating"),
        open_hours: row.get("open_hours"),
        is_open: row.get("is_open"),
        price_band: row.get("price_band"),
        avg_prep_minutes: row.get("avg_prep_minutes"),
        min_price_inr: row.get("min_price_inr"),
        max_price_inr: row.get("max_price_inr"),
        avg_price_inr: row.get("avg_price_inr"),
        image_key: row.get("image_key"),
    }
}

pub(crate) fn row_to_dish(row: &PgRow) -> Result<Dish, DomainError> {
    let veg_raw: String = row.get("veg_type");
    let veg_type: VegType = veg_raw
        .parse()
        .map_err(|_| DomainError::internal(format!("Invalid veg_type in DB: {veg_raw}")))?;

    Ok(Dish {
        id: row.get("id"),
        restaurant_id: row.get("restaurant_id"),
        name: row.get("name"),
        veg_type,
        jain_friendly: row.get("jain_friendly"),
        spice_level: row.get("spice_level"),
        allergens: row.get("allergens"),
        price: row.get("price"),
        prep_minutes: row.get("prep_minutes"),
        rating: row.get("rating"),
        is_available: row.get("is_available"),
        image_key: row.get("image_key"),
    })
}

fn escape_like(input: &str) -> String {
    input
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

//! User profile read/update use cases.

use std::sync::Arc;

use uuid::Uuid;

use crate::application::ports::{ProfileUpdateParams, UserRepository};
use crate::domain::errors::DomainError;
use crate::domain::user::{Diet, User, normalize_allergens, resolve_city, resolve_coordinates};

#[derive(Debug, Clone, Default)]
pub struct UpdateProfileCommand {
    pub name: Option<String>,
    pub address: Option<String>,
    pub city: Option<String>,
    pub lat: Option<f64>,
    pub lng: Option<f64>,
    pub diet: Option<String>,
    pub allergens: Option<Vec<String>>,
    pub default_budget: Option<Option<i32>>,
}

#[derive(Clone)]
pub struct ProfileService {
    users: Arc<dyn UserRepository>,
}

impl ProfileService {
    pub fn new(users: Arc<dyn UserRepository>) -> Self {
        Self { users }
    }

    pub async fn get_profile(&self, user_id: Uuid) -> Result<User, DomainError> {
        self.users
            .find_user_by_id(user_id)
            .await?
            .ok_or_else(|| DomainError::not_found("NOT_FOUND", "User not found."))
    }

    pub async fn update_profile(
        &self,
        current_user: &User,
        cmd: UpdateProfileCommand,
    ) -> Result<User, DomainError> {
        let city_info = match cmd.city.as_deref() {
            Some(raw_city) => Some(resolve_city(raw_city)?),
            None => None,
        };

        let (lat, lng) = match (city_info, cmd.lat, cmd.lng) {
            (Some(city), None, None) => (Some(city.lat), Some(city.lng)),
            (Some(city), lat_opt, lng_opt) => {
                let (lat_v, lng_v) = resolve_coordinates(city, lat_opt, lng_opt)?;
                (Some(lat_v), Some(lng_v))
            }
            (None, Some(lat_v), Some(lng_v)) => {
                let current_city = resolve_city(&current_user.city)?;
                let (lat_v, lng_v) = resolve_coordinates(current_city, Some(lat_v), Some(lng_v))?;
                (Some(lat_v), Some(lng_v))
            }
            (None, None, None) => (None, None),
            (None, _, _) => {
                return Err(DomainError::bad_request(
                    "INVALID_COORDINATES",
                    "Both lat and lng must be provided together.",
                    None,
                ));
            }
        };

        let diet = match cmd.diet.as_deref() {
            Some(raw) => Some(raw.parse::<Diet>()?),
            None => None,
        };

        let allergens = cmd.allergens.as_deref().map(normalize_allergens);

        if let Some(Some(budget)) = cmd.default_budget
            && budget <= 0
        {
            return Err(DomainError::bad_request(
                "INVALID_BUDGET",
                "default_budget must be a positive integer (INR).",
                None,
            ));
        }

        let name = cmd.name.map(|s| s.trim().to_string());
        let address = cmd.address.map(|s| s.trim().to_string());
        if let Some(addr) = address.as_deref()
            && addr.is_empty()
        {
            return Err(DomainError::bad_request(
                "INVALID_INPUT",
                "Address cannot be empty.",
                None,
            ));
        }

        self.users
            .update_profile(
                current_user.id,
                ProfileUpdateParams {
                    name,
                    address,
                    city: city_info.map(|c| c.name.to_string()),
                    lat,
                    lng,
                    diet,
                    allergens,
                    default_budget: cmd.default_budget,
                },
            )
            .await
    }
}

//! User, dietary profile, city, and allergen domain models.

use std::collections::BTreeSet;
use std::str::FromStr;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::domain::errors::DomainError;

/// Supported dietary profiles matching the external API contract.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Diet {
    Veg,
    Jain,
    Eggetarian,
    Nonveg,
}

impl Diet {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Veg => "veg",
            Self::Jain => "jain",
            Self::Eggetarian => "eggetarian",
            Self::Nonveg => "nonveg",
        }
    }
}

impl FromStr for Diet {
    type Err = DomainError;

    fn from_str(raw: &str) -> Result<Self, Self::Err> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "veg" | "vegetarian" => Ok(Self::Veg),
            "jain" => Ok(Self::Jain),
            "eggetarian" | "egg" => Ok(Self::Eggetarian),
            "nonveg" | "non-veg" | "non_veg" => Ok(Self::Nonveg),
            other => Err(DomainError::bad_request(
                "INVALID_DIET",
                format!("Invalid diet '{other}'. Expected one of: veg, jain, eggetarian, nonveg."),
                None,
            )),
        }
    }
}

/// Supported delivery cities with canonical names and default coordinates.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CityInfo {
    pub name: &'static str,
    pub lat: f64,
    pub lng: f64,
}

pub const SUPPORTED_CITIES: &[CityInfo] = &[
    CityInfo {
        name: "Bengaluru",
        lat: 12.9716,
        lng: 77.5946,
    },
    CityInfo {
        name: "Chennai",
        lat: 13.0827,
        lng: 80.2707,
    },
    CityInfo {
        name: "Delhi",
        lat: 28.6139,
        lng: 77.2090,
    },
    CityInfo {
        name: "Hyderabad",
        lat: 17.3850,
        lng: 78.4867,
    },
    CityInfo {
        name: "Mumbai",
        lat: 19.0760,
        lng: 72.8777,
    },
    CityInfo {
        name: "Pune",
        lat: 18.5204,
        lng: 73.8567,
    },
];

/// Resolves a user-provided city name (case-insensitive) to canonical metadata.
pub fn resolve_city(raw: &str) -> Result<CityInfo, DomainError> {
    let trimmed = raw.trim();
    if let Some(info) = SUPPORTED_CITIES
        .iter()
        .copied()
        .find(|c| c.name.eq_ignore_ascii_case(trimmed))
    {
        return Ok(info);
    }
    if trimmed.eq_ignore_ascii_case("bangalore") {
        return Ok(SUPPORTED_CITIES[0]);
    }
    Err(DomainError::bad_request(
        "INVALID_CITY",
        format!(
            "Unsupported city '{trimmed}'. Expected one of: Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, Pune."
        ),
        None,
    ))
}

/// Normalizes allergen strings to canonical lowercase singular values matching the dataset.
///
/// Examples: `"Peanuts"` -> `"peanut"`, `"tree nuts"` -> `"tree_nut"`, `"eggs"` -> `"egg"`.
pub fn normalize_allergen(raw: &str) -> String {
    let cleaned = raw.trim().to_ascii_lowercase().replace(['-', ' '], "_");
    match cleaned.as_str() {
        "peanut" | "peanuts" => "peanut".to_string(),
        "tree_nut" | "tree_nuts" | "treenut" | "treenuts" | "nut" | "nuts" => {
            "tree_nut".to_string()
        }
        "shell_fish" | "shellfish" | "shrimp" | "prawn" | "prawns" => "shellfish".to_string(),
        "egg" | "eggs" => "egg".to_string(),
        "dairy" | "milk" | "lactose" => "dairy".to_string(),
        "gluten" | "wheat" => "gluten".to_string(),
        "soy" | "soya" | "soybean" | "soybeans" => "soy".to_string(),
        other => other.to_string(),
    }
}

/// Normalizes, deduplicates, and sorts a list of allergens.
pub fn normalize_allergens(raw: &[String]) -> Vec<String> {
    let mut unique = BTreeSet::new();
    for item in raw {
        let normalized = normalize_allergen(item);
        if !normalized.is_empty() {
            unique.insert(normalized);
        }
    }
    unique.into_iter().collect()
}

/// Validates and normalizes an email address.
pub fn normalize_email(raw: &str) -> Result<String, DomainError> {
    let email = raw.trim().to_ascii_lowercase();
    let Some((local, domain)) = email.split_once('@') else {
        return Err(DomainError::bad_request(
            "INVALID_EMAIL",
            "Email address must contain '@'.",
            None,
        ));
    };
    if local.is_empty() || domain.is_empty() || !domain.contains('.') || email.contains(' ') {
        return Err(DomainError::bad_request(
            "INVALID_EMAIL",
            "Email address format is invalid.",
            None,
        ));
    }
    Ok(email)
}

/// Validates optional coordinates. Both `lat` and `lng` must be supplied together.
pub fn resolve_coordinates(
    city: CityInfo,
    lat: Option<f64>,
    lng: Option<f64>,
) -> Result<(f64, f64), DomainError> {
    match (lat, lng) {
        (None, None) => Ok((city.lat, city.lng)),
        (Some(lat_v), Some(lng_v)) => {
            if !(-90.0..=90.0).contains(&lat_v) || !(-180.0..=180.0).contains(&lng_v) {
                return Err(DomainError::bad_request(
                    "INVALID_COORDINATES",
                    "Latitude must be within [-90, 90] and longitude within [-180, 180].",
                    None,
                ));
            }
            Ok((lat_v, lng_v))
        }
        _ => Err(DomainError::bad_request(
            "INVALID_COORDINATES",
            "Both lat and lng must be provided together.",
            None,
        )),
    }
}

/// Authenticated user record and dietary profile.
#[derive(Debug, Clone, Serialize)]
pub struct User {
    pub id: Uuid,
    pub email: Option<String>,
    pub name: String,
    pub is_eval_user: bool,
    pub address: String,
    pub city: String,
    pub lat: f64,
    pub lng: f64,
    pub diet: Diet,
    pub allergens: Vec<String>,
    pub default_budget: Option<i32>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Internal user record including the Argon2 password hash (never serialized).
#[derive(Debug, Clone)]
pub struct UserCredentials {
    pub user: User,
    pub password_hash: String,
}

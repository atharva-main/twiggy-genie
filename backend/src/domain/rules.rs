//! Deterministic business and safety rules enforced strictly in backend code.

use serde_json::json;
use sha2::{Digest, Sha256};

use crate::domain::catalog::{Dish, VegType};
use crate::domain::errors::DomainError;
use crate::domain::order::{CartItemDetail, PricingConfig, PricingSummary};
use crate::domain::user::{Diet, normalize_allergens};

/// Orders strictly above this amount (INR) require explicit re-confirmation.
pub const HIGH_VALUE_THRESHOLD_INR: i32 = 2000;

/// Maximum quantity permitted per line item in a cart.
pub const MAX_ITEM_QUANTITY: i32 = 50;

/// Checks whether a dish satisfies a user's dietary profile.
pub fn is_diet_compatible(diet: Diet, veg_type: VegType, jain_friendly: bool) -> bool {
    match diet {
        Diet::Veg => veg_type == VegType::Veg,
        Diet::Jain => veg_type == VegType::Veg && jain_friendly,
        Diet::Eggetarian => matches!(veg_type, VegType::Veg | VegType::Egg),
        Diet::Nonveg => true,
    }
}

/// Returns the sorted list of conflicting normalized allergens between a dish and a user profile.
pub fn allergen_conflicts(dish_allergens: &[String], user_allergens: &[String]) -> Vec<String> {
    if dish_allergens.is_empty() || user_allergens.is_empty() {
        return Vec::new();
    }
    let normalized_user = normalize_allergens(user_allergens);
    let normalized_dish = normalize_allergens(dish_allergens);
    normalized_dish
        .into_iter()
        .filter(|a| normalized_user.contains(a))
        .collect()
}

/// Returns compatibility status and human-readable reasons why a dish is blocked for a profile.
pub fn dish_block_reasons(dish: &Dish, diet: Diet, user_allergens: &[String]) -> Vec<String> {
    let mut reasons = Vec::new();
    if !dish.is_available {
        reasons.push("UNAVAILABLE".to_string());
    }
    if !is_diet_compatible(diet, dish.veg_type, dish.jain_friendly) {
        reasons.push(format!("DIET_VIOLATION:{}", diet.as_str()));
    }
    let conflicts = allergen_conflicts(&dish.allergens, user_allergens);
    if !conflicts.is_empty() {
        reasons.push(format!("ALLERGEN_VIOLATION:{}", conflicts.join(",")));
    }
    reasons
}

/// Enforces availability, restaurant open status, diet, and allergen rules for a single dish.
pub fn validate_dish_for_user(
    dish: &Dish,
    restaurant_is_open: bool,
    restaurant_id: &str,
    diet: Diet,
    user_allergens: &[String],
) -> Result<(), DomainError> {
    if !restaurant_is_open {
        return Err(DomainError::conflict(
            "RESTAURANT_CLOSED",
            format!(
                "This restaurant ({restaurant_id}) is currently closed and cannot accept orders."
            ),
            Some(json!({ "restaurant_id": restaurant_id })),
        ));
    }

    if !dish.is_available {
        return Err(DomainError::conflict(
            "DISH_UNAVAILABLE",
            format!("Dish {} ({}) is currently unavailable.", dish.id, dish.name),
            Some(json!({ "dish_id": dish.id })),
        ));
    }

    if !is_diet_compatible(diet, dish.veg_type, dish.jain_friendly) {
        return Err(DomainError::unprocessable(
            "DIET_VIOLATION",
            format!(
                "Cannot add {} ({}): doesn't match your {} diet.",
                dish.name,
                dish.id,
                diet.as_str(),
            ),
            Some(json!({
                "dish_id": dish.id,
                "diet": diet.as_str(),
                "veg_type": dish.veg_type.as_str(),
                "jain_friendly": dish.jain_friendly,
            })),
        ));
    }

    let conflicts = allergen_conflicts(&dish.allergens, user_allergens);
    if !conflicts.is_empty() {
        let readable: Vec<String> = conflicts.iter().map(|a| a.replace('_', " ")).collect();
        return Err(DomainError::unprocessable(
            "ALLERGEN_VIOLATION",
            format!(
                "Cannot add {} ({}): contains {}.",
                dish.name,
                dish.id,
                readable.join(", ")
            ),
            Some(json!({
                "dish_id": dish.id,
                "conflicts": conflicts,
            })),
        ));
    }

    Ok(())
}

/// Validates a line item quantity (must be positive and bounded).
pub fn validate_quantity(quantity: i32, allow_zero: bool) -> Result<(), DomainError> {
    let min = if allow_zero { 0 } else { 1 };
    if quantity < min || quantity > MAX_ITEM_QUANTITY {
        return Err(DomainError::bad_request(
            "INVALID_QUANTITY",
            format!("Quantity must be between {min} and {MAX_ITEM_QUANTITY}."),
            Some(json!({ "quantity": quantity, "min": min, "max": MAX_ITEM_QUANTITY })),
        ));
    }
    Ok(())
}

/// Computes authoritative pricing from server-side subtotal and configured fees/taxes.
pub fn compute_pricing(subtotal_inr: i32, config: PricingConfig) -> PricingSummary {
    if subtotal_inr <= 0 {
        return PricingSummary {
            subtotal_inr: 0,
            delivery_fee_inr: 0,
            tax_inr: 0,
            total_inr: 0,
        };
    }

    let delivery_fee_inr = if subtotal_inr >= config.free_delivery_min_inr {
        0
    } else {
        config.delivery_fee_inr
    };

    let tax_inr = ((i64::from(subtotal_inr) * i64::from(config.tax_rate_bps)) + 5_000) / 10_000;
    let tax_inr = i32::try_from(tax_inr).unwrap_or(0);
    let total_inr = subtotal_inr
        .saturating_add(delivery_fee_inr)
        .saturating_add(tax_inr);

    PricingSummary {
        subtotal_inr,
        delivery_fee_inr,
        tax_inr,
        total_inr,
    }
}

/// Returns true when the payable total requires explicit high-value re-confirmation (> ₹2,000).
pub fn requires_high_value_reconfirm(total_inr: i32) -> bool {
    total_inr > HIGH_VALUE_THRESHOLD_INR
}

/// Computes great-circle distance in kilometers using the Haversine formula.
pub fn haversine_km(lat1: f64, lng1: f64, lat2: f64, lng2: f64) -> f64 {
    const EARTH_RADIUS_KM: f64 = 6_371.0;
    let d_lat = (lat2 - lat1).to_radians();
    let d_lng = (lng2 - lng1).to_radians();
    let lat1_rad = lat1.to_radians();
    let lat2_rad = lat2.to_radians();

    let a =
        (d_lat / 2.0).sin().powi(2) + lat1_rad.cos() * lat2_rad.cos() * (d_lng / 2.0).sin().powi(2);
    let c = 2.0 * a.sqrt().asin();
    (EARTH_RADIUS_KM * c * 100.0).round() / 100.0
}

/// Computes ETA in whole minutes: `prep_minutes + max(5, ceil(distance_km * 4) + 5)`.
///
/// Assumes ~15 km/h urban courier speed plus a 5-minute pickup/handoff buffer.
pub fn estimate_eta_minutes(prep_minutes: i32, distance_km: f64) -> i32 {
    let travel = (distance_km * 4.0).ceil() as i32 + 5;
    prep_minutes.max(0) + travel.max(5)
}

/// Produces a deterministic SHA-256 fingerprint of a cart preview so `place_order`
/// rejects confirmations if items, prices, fees, or delivery address changed.
pub fn compute_cart_snapshot_hash(
    restaurant_id: &str,
    items: &[CartItemDetail],
    pricing: &PricingSummary,
    delivery_address: &str,
) -> String {
    let mut sorted: Vec<(&str, i32, i32)> = items
        .iter()
        .map(|i| (i.dish_id.as_str(), i.quantity, i.unit_price_inr))
        .collect();
    sorted.sort_by(|a, b| a.0.cmp(b.0));

    let mut hasher = Sha256::new();
    hasher.update(restaurant_id.as_bytes());
    hasher.update(b"|");
    hasher.update(delivery_address.as_bytes());
    hasher.update(b"|");
    hasher.update(pricing.subtotal_inr.to_string().as_bytes());
    hasher.update(b":");
    hasher.update(pricing.delivery_fee_inr.to_string().as_bytes());
    hasher.update(b":");
    hasher.update(pricing.tax_inr.to_string().as_bytes());
    hasher.update(b":");
    hasher.update(pricing.total_inr.to_string().as_bytes());
    hasher.update(b"|");
    for (dish_id, qty, price) in sorted {
        hasher.update(dish_id.as_bytes());
        hasher.update(b"=");
        hasher.update(qty.to_string().as_bytes());
        hasher.update(b"@");
        hasher.update(price.to_string().as_bytes());
        hasher.update(b";");
    }
    hex::encode(hasher.finalize())
}

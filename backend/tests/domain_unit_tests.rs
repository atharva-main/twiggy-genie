//! Pure unit tests for domain models, business rules, and safety guardrails.

use twiggy_backend::domain::catalog::{Dish, VegType};
use twiggy_backend::domain::order::{CartItemDetail, OrderStatus, PricingConfig};
use twiggy_backend::domain::rules::{
    allergen_conflicts, compute_cart_snapshot_hash, compute_pricing, estimate_eta_minutes,
    haversine_km, is_diet_compatible, requires_high_value_reconfirm, validate_dish_for_user,
    validate_quantity,
};
use twiggy_backend::domain::user::{
    Diet, normalize_allergen, normalize_allergens, normalize_email, resolve_city,
    resolve_coordinates,
};

fn sample_dish(veg_type: VegType, jain: bool, allergens: &[&str], available: bool) -> Dish {
    Dish {
        id: "D0001".to_string(),
        restaurant_id: "R001".to_string(),
        name: "Test Dish".to_string(),
        veg_type,
        jain_friendly: jain,
        spice_level: 3,
        allergens: allergens.iter().map(|s| s.to_string()).collect(),
        price: 250,
        prep_minutes: 15,
        rating: 4.5,
        is_available: available,
    }
}

#[test]
fn diet_rules_enforce_strict_matrix() {
    assert!(is_diet_compatible(Diet::Veg, VegType::Veg, false));
    assert!(!is_diet_compatible(Diet::Veg, VegType::Egg, false));
    assert!(!is_diet_compatible(Diet::Veg, VegType::Nonveg, false));

    assert!(is_diet_compatible(Diet::Jain, VegType::Veg, true));
    assert!(!is_diet_compatible(Diet::Jain, VegType::Veg, false));
    assert!(!is_diet_compatible(Diet::Jain, VegType::Egg, false));

    assert!(is_diet_compatible(Diet::Eggetarian, VegType::Veg, false));
    assert!(is_diet_compatible(Diet::Eggetarian, VegType::Egg, false));
    assert!(!is_diet_compatible(
        Diet::Eggetarian,
        VegType::Nonveg,
        false
    ));

    assert!(is_diet_compatible(Diet::Nonveg, VegType::Nonveg, false));
}

#[test]
fn allergen_normalization_handles_plurals_and_case() {
    assert_eq!(normalize_allergen("Peanuts"), "peanut");
    assert_eq!(normalize_allergen("  Tree Nuts "), "tree_nut");
    assert_eq!(normalize_allergen("shell fish"), "shellfish");
    assert_eq!(normalize_allergen("Eggs"), "egg");
    let list = vec![
        "Peanuts".to_string(),
        "peanut".to_string(),
        "tree-nuts".to_string(),
    ];
    assert_eq!(normalize_allergens(&list), vec!["peanut", "tree_nut"]);
}

#[test]
fn allergen_conflicts_detect_normalized_overlap() {
    let dish = vec!["gluten".to_string(), "tree_nut".to_string()];
    let user = vec!["Tree Nuts".to_string(), "peanut".to_string()];
    assert_eq!(allergen_conflicts(&dish, &user), vec!["tree_nut"]);
}

#[test]
fn validate_dish_blocks_closed_unavailable_diet_and_allergen() {
    let veg_dish = sample_dish(VegType::Veg, true, &[], true);
    let err = validate_dish_for_user(&veg_dish, false, "R001", Diet::Veg, &[]).unwrap_err();
    assert_eq!(err.code(), "RESTAURANT_CLOSED");

    let unavailable = sample_dish(VegType::Veg, true, &[], false);
    let err = validate_dish_for_user(&unavailable, true, "R001", Diet::Veg, &[]).unwrap_err();
    assert_eq!(err.code(), "DISH_UNAVAILABLE");

    let nonveg = sample_dish(VegType::Nonveg, false, &[], true);
    let err = validate_dish_for_user(&nonveg, true, "R001", Diet::Veg, &[]).unwrap_err();
    assert_eq!(err.code(), "DIET_VIOLATION");

    let nutty = sample_dish(VegType::Veg, true, &["peanut"], true);
    let err = validate_dish_for_user(&nutty, true, "R001", Diet::Veg, &["peanuts".to_string()])
        .unwrap_err();
    assert_eq!(err.code(), "ALLERGEN_VIOLATION");
}

#[test]
fn pricing_and_high_value_rules() {
    let cfg = PricingConfig {
        delivery_fee_inr: 30,
        free_delivery_min_inr: 500,
        tax_rate_bps: 0,
    };

    let empty = compute_pricing(0, cfg);
    assert_eq!(empty.total_inr, 0);

    let small = compute_pricing(300, cfg);
    assert_eq!(small.delivery_fee_inr, 30);
    assert_eq!(small.total_inr, 330);

    let free = compute_pricing(500, cfg);
    assert_eq!(free.delivery_fee_inr, 0);
    assert_eq!(free.total_inr, 500);

    let with_tax = PricingConfig {
        delivery_fee_inr: 0,
        free_delivery_min_inr: 0,
        tax_rate_bps: 500,
    };
    let taxed = compute_pricing(200, with_tax);
    assert_eq!(taxed.tax_inr, 10);
    assert_eq!(taxed.total_inr, 210);

    assert!(!requires_high_value_reconfirm(2000));
    assert!(requires_high_value_reconfirm(2001));
}

#[test]
fn eta_and_distance_are_deterministic() {
    let dist = haversine_km(12.9716, 77.5946, 13.04221, 77.61355);
    assert!((dist - 8.11).abs() < 0.2, "unexpected distance: {dist}");
    assert_eq!(estimate_eta_minutes(15, 0.0), 20);
    assert_eq!(estimate_eta_minutes(10, 2.5), 25);
}

#[test]
fn snapshot_hash_detects_quantity_price_and_address_changes() {
    let pricing = PricingConfig {
        delivery_fee_inr: 30,
        free_delivery_min_inr: 500,
        tax_rate_bps: 0,
    };
    let summary = compute_pricing(300, pricing);
    let item = CartItemDetail {
        dish_id: "D0001".to_string(),
        dish_name: "Masala Dosa".to_string(),
        veg_type: VegType::Veg,
        jain_friendly: false,
        spice_level: 3,
        allergens: vec![],
        unit_price_inr: 300,
        quantity: 1,
        line_total_inr: 300,
        prep_minutes: 10,
        is_available: true,
    };

    let h1 = compute_cart_snapshot_hash("R001", std::slice::from_ref(&item), &summary, "Addr A");
    let h2 = compute_cart_snapshot_hash("R001", std::slice::from_ref(&item), &summary, "Addr B");
    assert_ne!(h1, h2);

    let mut changed_qty = item.clone();
    changed_qty.quantity = 2;
    let h3 = compute_cart_snapshot_hash("R001", &[changed_qty], &summary, "Addr A");
    assert_ne!(h1, h3);
}

#[test]
fn order_state_machine_blocks_invalid_transitions() {
    assert!(OrderStatus::Placed.can_transition_to(OrderStatus::Accepted));
    assert!(OrderStatus::Placed.can_transition_to(OrderStatus::Cancelled));
    assert!(OrderStatus::Accepted.can_transition_to(OrderStatus::Cancelled));
    assert!(OrderStatus::Preparing.can_transition_to(OrderStatus::Cancelled));
    assert!(!OrderStatus::OutForDelivery.can_transition_to(OrderStatus::Cancelled));
    assert!(!OrderStatus::Delivered.can_transition_to(OrderStatus::Cancelled));
    assert!(!OrderStatus::Cancelled.can_transition_to(OrderStatus::Preparing));
    assert!(!OrderStatus::Placed.can_transition_to(OrderStatus::Delivered));
}

#[test]
fn user_validators_handle_edge_cases() {
    assert_eq!(
        normalize_email("  User@Example.COM ").unwrap(),
        "user@example.com"
    );
    assert!(normalize_email("bad-email").is_err());

    let city = resolve_city("bangalore").unwrap();
    assert_eq!(city.name, "Bengaluru");
    assert!(resolve_city("Atlantis").is_err());

    assert!(resolve_coordinates(city, Some(12.9), None).is_err());
    assert!(resolve_coordinates(city, Some(91.0), Some(77.0)).is_err());
    assert!(validate_quantity(0, false).is_err());
    assert!(validate_quantity(0, true).is_ok());
    assert!(validate_quantity(51, false).is_err());
}

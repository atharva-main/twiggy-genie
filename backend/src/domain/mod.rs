//! Pure domain layer: entities, value objects, business rules, and errors.
//!
//! This module has zero dependency on HTTP (`axum`) or PostgreSQL (`sqlx`).

pub mod catalog;
pub mod chat;
pub mod errors;
pub mod order;
pub mod rules;
pub mod user;

//! Time-of-day (IST) and cached Open-Meteo weather context for smart meal suggestions.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use chrono::{FixedOffset, Timelike, Utc};
use reqwest::Client;
use serde::Serialize;
use serde_json::Value;

use crate::domain::user::resolve_city;

const WEATHER_CACHE_TTL: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, Clone, Serialize)]
pub struct WeatherInfo {
    pub temp_c: f64,
    pub condition: String,
    pub is_rainy: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct MealContext {
    pub city: String,
    pub meal_slot: String,
    pub greeting: String,
    pub suggested_cuisines: Vec<String>,
    pub weather: Option<WeatherInfo>,
}

impl MealContext {
    pub fn prompt_summary(&self) -> String {
        let cuisines = self.suggested_cuisines.join(", ");
        match &self.weather {
            Some(w) => format!(
                "meal_slot={}, weather={:.0}°C {}, suggested_cuisines=[{}]",
                self.meal_slot, w.temp_c, w.condition, cuisines
            ),
            None => format!(
                "meal_slot={}, suggested_cuisines=[{}]",
                self.meal_slot, cuisines
            ),
        }
    }
}

#[derive(Clone)]
pub struct ContextService {
    http: Client,
    cache: Arc<Mutex<HashMap<String, (Instant, WeatherInfo)>>>,
}

impl Default for ContextService {
    fn default() -> Self {
        Self::new()
    }
}

impl ContextService {
    pub fn new() -> Self {
        let http = Client::builder()
            .connect_timeout(Duration::from_secs(2))
            .timeout(Duration::from_secs(3))
            .build()
            .unwrap_or_else(|_| Client::new());
        Self {
            http,
            cache: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Returns the IST meal slot and best-effort weather summary (falls back silently if offline).
    pub async fn get_context(&self, city_raw: &str) -> MealContext {
        let city_info = resolve_city(city_raw).unwrap_or(crate::domain::user::SUPPORTED_CITIES[0]);
        let ist = FixedOffset::east_opt(5 * 3600 + 30 * 60).expect("valid IST offset");
        let hour = Utc::now().with_timezone(&ist).hour();

        let (meal_slot, greeting, mut cuisines) = meal_slot_for_hour(hour);
        let weather = self
            .fetch_weather_cached(city_info.name, city_info.lat, city_info.lng)
            .await;

        if let Some(ref w) = weather {
            if w.is_rainy {
                for pick in ["Street Food", "Chinese", "North Indian"] {
                    if !cuisines.contains(&pick) {
                        cuisines.insert(0, pick);
                    }
                }
            } else if w.temp_c >= 32.0 {
                for pick in ["Desserts", "Healthy"] {
                    if !cuisines.contains(&pick) {
                        cuisines.insert(0, pick);
                    }
                }
            }
        }
        cuisines.truncate(4);

        MealContext {
            city: city_info.name.to_string(),
            meal_slot: meal_slot.to_string(),
            greeting: greeting.to_string(),
            suggested_cuisines: cuisines.into_iter().map(str::to_string).collect(),
            weather,
        }
    }

    async fn fetch_weather_cached(&self, city: &str, lat: f64, lng: f64) -> Option<WeatherInfo> {
        {
            let guard = self
                .cache
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some((stored_at, info)) = guard.get(city)
                && stored_at.elapsed() < WEATHER_CACHE_TTL
            {
                return Some(info.clone());
            }
        }

        let url = format!(
            "https://api.open-meteo.com/v1/forecast?latitude={lat:.4}&longitude={lng:.4}&current=temperature_2m,weather_code"
        );
        let resp = self.http.get(&url).send().await.ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let body: Value = resp.json().await.ok()?;
        let temp_c = body.pointer("/current/temperature_2m")?.as_f64()?;
        let code = body
            .pointer("/current/weather_code")
            .and_then(Value::as_i64)
            .unwrap_or(0);
        let (condition, is_rainy) = describe_wmo_code(code);
        let info = WeatherInfo {
            temp_c,
            condition: condition.to_string(),
            is_rainy,
        };

        let mut guard = self
            .cache
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        guard.insert(city.to_string(), (Instant::now(), info.clone()));
        Some(info)
    }
}

pub fn meal_slot_for_hour(hour: u32) -> (&'static str, &'static str, Vec<&'static str>) {
    match hour {
        5..=10 => (
            "breakfast",
            "Good morning",
            vec!["South Indian", "Healthy", "Street Food"],
        ),
        11..=15 => (
            "lunch",
            "Good afternoon",
            vec!["Biryani", "North Indian", "South Indian", "Healthy"],
        ),
        16..=18 => (
            "evening snack",
            "Good evening",
            vec!["Street Food", "Desserts", "Chinese"],
        ),
        19..=22 => (
            "dinner",
            "Good evening",
            vec!["North Indian", "Biryani", "Chinese", "Seafood"],
        ),
        _ => (
            "late night",
            "Late-night craving?",
            vec!["Biryani", "Chinese", "Street Food", "Desserts"],
        ),
    }
}

fn describe_wmo_code(code: i64) -> (&'static str, bool) {
    match code {
        0 => ("Clear", false),
        1..=2 => ("Partly cloudy", false),
        3 => ("Cloudy", false),
        45 | 48 => ("Foggy", false),
        51..=57 => ("Drizzle", true),
        61..=67 | 80..=82 => ("Rain", true),
        71..=77 | 85..=86 => ("Snow", false),
        95..=99 => ("Thunderstorm", true),
        _ => ("Mild", false),
    }
}

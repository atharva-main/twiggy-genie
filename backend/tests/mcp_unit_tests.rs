//! Offline unit tests verifying MCP tool registry definitions and safety invariants.

use std::collections::HashSet;

use twiggy_backend::api::mcp::schemas::list_tools;

#[test]
fn exposes_all_required_and_safe_convenience_tools() {
    let tools = list_tools();
    let names: HashSet<&str> = tools
        .iter()
        .filter_map(|t| t.get("name").and_then(|v| v.as_str()))
        .collect();

    for required in [
        "search_restaurants",
        "get_menu",
        "add_to_cart",
        "view_cart",
        "preview_order",
        "place_order",
        "track_order",
        "cancel_order",
    ] {
        assert!(
            names.contains(required),
            "missing required tool: {required}"
        );
    }

    for extra in [
        "search_dishes",
        "get_favorites",
        "update_cart_item",
        "remove_from_cart",
        "clear_cart",
        "list_orders",
        "get_restaurant",
        "get_profile",
    ] {
        assert!(names.contains(extra), "missing convenience tool: {extra}");
    }

    assert_eq!(tools.len(), 16);
    assert!(
        !names.contains("update_profile"),
        "update_profile must not be exposed over MCP"
    );
}

#[test]
fn every_tool_has_strict_input_and_object_output_schema() {
    for tool in list_tools() {
        let name = tool["name"].as_str().expect("name");
        assert!(
            !tool["description"].as_str().unwrap_or("").trim().is_empty(),
            "{name}: empty description"
        );

        let input = &tool["inputSchema"];
        assert_eq!(
            input["type"], "object",
            "{name}: inputSchema must be object"
        );
        assert_eq!(
            input["additionalProperties"], false,
            "{name}: inputSchema must deny unknown fields"
        );

        let output = &tool["outputSchema"];
        assert_eq!(
            output["type"], "object",
            "{name}: outputSchema must be object"
        );
        assert!(
            output["required"].is_array(),
            "{name}: outputSchema must list required fields"
        );
    }
}

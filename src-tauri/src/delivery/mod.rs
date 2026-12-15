//! Subsistema cohesivo de entrega (`delivery`): GitHub, Pull Requests,
//! autenticación CLI/API, Larry, automatización de CI, limpieza post-merge y
//! evidencias SARIF/salud vinculadas al SHA (H4.4 / HALL-139, HALL-144, HALL-170, HALL-183).

pub mod api;
pub mod capability;
pub mod ci;
pub mod coauthor;
pub mod delivery_auto;
pub mod github;
pub mod github_issue_mutations;
pub mod github_issues;
pub mod github_login;
pub mod github_pr;
pub mod health;
pub mod larry;
pub mod post_merge;
pub mod pr;

pub use capability::CAPABILITY;

@echo off
setlocal

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"

start "Twiggy Genie - Backend" /D "%ROOT%" cmd /k "cargo run --manifest-path backend/Cargo.toml"
start "Twiggy Genie - Frontend" /D "%ROOT%" cmd /k "npm --prefix frontend run dev"

endlocal

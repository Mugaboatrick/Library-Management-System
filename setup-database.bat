@echo off
REM ============================================================
REM Hope Haven Library - Fresh Database Setup
REM Requires mysql client in PATH (or edit MYSQL below)
REM ============================================================

set MYSQL=mysql
set DBUSER=root

echo.
echo Importing the complete schema and reference data.
echo This creates hope_haven_library and intentionally fails if it already exists.
%MYSQL% -u %DBUSER% -p < "%~dp0database\hope_haven_library_rebuilt.sql"
if errorlevel 1 (
  echo ERROR importing schema. No database or table was dropped.
  echo Check credentials and confirm hope_haven_library does not already exist.
  pause
  exit /b 1
)

echo.
echo Schema created. No demo users or sample book records were inserted.
echo Set DB_HOST, DB_PORT, DB_USER, DB_PASSWORD and DB_NAME in backend\.env.
echo Set DB_NAME=hope_haven_library.
echo Then run:  cd backend ^&^& npm start
echo            cd frontend ^&^& npm run dev
echo.
pause

-- Runs once when the Postgres volume is first created.
-- A separate database for the automated tests so they never touch dev data.
CREATE DATABASE citewise_test;

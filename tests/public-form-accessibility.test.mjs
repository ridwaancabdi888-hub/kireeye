import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  normalizeLanguage,
  readLanguagePreference,
  writeLanguagePreference,
} from "../lib/language-preference.ts";
import { parseVehicleSearch } from "../lib/vehicle-search.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const pages = {
  home: readFileSync(resolve(root, "app/page.tsx"), "utf8"),
  filters: readFileSync(resolve(root, "app/vehicles/page.tsx"), "utf8"),
  details: readFileSync(resolve(root, "app/vehicles/[id]/page.tsx"), "utf8"),
  booking: readFileSync(resolve(root, "app/booking/page.tsx"), "utf8"),
};
const languageSwitcher = readFileSync(resolve(root, "components/LanguageSwitcher.tsx"), "utf8");
const vehicleCard = readFileSync(resolve(root, "components/VehicleCard.tsx"), "utf8");
const navbar = readFileSync(resolve(root, "components/Navbar.tsx"), "utf8");
const skipLinkStyles = readFileSync(resolve(root, "app/skip-link.css"), "utf8");
const mobileStyles = readFileSync(resolve(root, "app/mobile.css"), "utf8");

function assertLabelledControls(source, ids) {
  for (const id of ids) {
    assert.match(source, new RegExp(`<label\\s+htmlFor=["']${id}["']`), `Missing label for ${id}`);
    assert.match(source, new RegExp(`<(?:input|select)[^>]+id=["']${id}["']`), `Missing control id ${id}`);
  }
}

test("homepage vehicle search controls have explicit labels", () => {
  assertLabelledControls(pages.home, [
    "home-location",
    "home-pickup-date",
    "home-return-date",
    "home-rental-type",
  ]);
});

test("vehicle filters have explicit labels and bounded price input", () => {
  assertLabelledControls(pages.filters, [
    "filter-location",
    "filter-category",
    "filter-max-price",
    "filter-sort",
  ]);
  assert.match(pages.filters, /id=["']filter-max-price["'][^>]+min=["']0["']/);
  assert.match(pages.filters, /id=["']filter-max-price["'][^>]+max=["']10000["']/);
  for (const maxPrice of ["abc", "Infinity", "-1"]) assert.equal(parseVehicleSearch({ maxPrice }).maxPrice, 0);
  assert.equal(parseVehicleSearch({ maxPrice: "10001" }).maxPrice, 10000);
  assert.match(pages.filters, /href=["']\/vehicles["']>Clear filters/);
});

test("vehicle results and booking links expose their context", () => {
  assert.match(pages.filters, /<section aria-labelledby=["']vehicle-results-title["']/);
  assert.match(vehicleCard, /<article className=["']card["'] aria-labelledby=\{titleId\}/);
  assert.match(vehicleCard, /<h3 id=\{titleId\}/);
  assert.match(vehicleCard, /aria-label=\{`Kirayso \$\{name\}, \$\{location\}`\}/);
});

test("vehicle detail booking controls have explicit labels", () => {
  assertLabelledControls(pages.details, [
    "details-pickup-location",
    "details-pickup-date",
    "details-return-date",
    "details-rental-type",
  ]);
});

test("booking form exposes labels, busy state, and errors", () => {
  assertLabelledControls(pages.booking, [
    "booking-pickup-at",
    "booking-return-at",
    "booking-rental-type",
    "booking-payment-method",
  ]);
  assert.match(pages.booking, /<form[^>]+aria-busy=\{loading\}/);
  assert.match(pages.booking, /className=["']form-message["'][^>]+role=["']alert["']/);
  assert.match(pages.booking, /type=["']submit["']/);
});

test("language selection stays available and exposes its current state", () => {
  assert.match(languageSwitcher, /role=["']group["'][^>]+aria-label=["']Choose language["']/);
  assert.match(languageSwitcher, /aria-pressed=\{language === item\.code\}/);
  assert.match(languageSwitcher, /<select[^>]+className=["']language-select["'][^>]+aria-label=["']Choose language["']/);
  assert.match(mobileStyles, /@media \(max-width: 600px\)[\s\S]*?\.language-switcher\s*\{\s*display: flex/);
  assert.match(mobileStyles, /@media \(max-width: 600px\)[\s\S]*?\.language-select\s*\{\s*display: block/);
});

test("language preferences normalize invalid values and survive unavailable storage", () => {
  assert.equal(normalizeLanguage("ar").dir, "rtl");
  assert.equal(normalizeLanguage("invalid").code, "so");

  const unavailable = () => { throw new Error("Storage blocked"); };
  assert.equal(readLanguagePreference(unavailable).code, "so");
  assert.equal(writeLanguagePreference(unavailable, "en").code, "en");

  let stored = "";
  const storage = () => ({
    getItem: () => "ar",
    setItem: (_key, value) => { stored = value; },
  });
  assert.equal(readLanguagePreference(storage).code, "ar");
  assert.equal(writeLanguagePreference(storage, "en").code, "en");
  assert.equal(stored, "en");
});

test("public navigation can be skipped by keyboard users", () => {
  assert.match(navbar, /className=["']skip-link["'][^>]+href=["']#main-content["']/);
  assert.match(navbar, /id=["']main-content["'][^>]+className=["']skip-target["'][^>]+tabIndex=\{-1\}/);
  assert.match(navbar, /<nav[^>]+aria-label=["']Main navigation["']/);
  assert.match(skipLinkStyles, /\.skip-link:focus\s*\{[\s\S]*?transform:\s*translateY\(0\)/);
});

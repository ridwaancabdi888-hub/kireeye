"use client";

import { useEffect, useState } from "react";
import { languageOptions, readLanguagePreference, writeLanguagePreference } from "@/lib/language-preference";

export function LanguageSwitcher() {
  const [language, setLanguage] = useState("so");

  useEffect(() => {
    const selected = readLanguagePreference(() => window.localStorage);
    setLanguage(selected.code);
    document.documentElement.lang = selected.code;
    document.documentElement.dir = selected.dir;
    document.cookie = `kireeye-language=${selected.code}; path=/; max-age=31536000; samesite=lax`;
  }, []);

  function change(code: string) {
    const selected = writeLanguagePreference(() => window.localStorage, code);
    setLanguage(selected.code);
    document.cookie = `kireeye-language=${selected.code}; path=/; max-age=31536000; samesite=lax`;
    document.documentElement.lang = selected.code;
    document.documentElement.dir = selected.dir;
    window.dispatchEvent(new CustomEvent("kireeye-language-change", { detail: selected.code }));
    window.location.reload();
  }

  return <div className="language-switcher" role="group" aria-label="Choose language">
    <div className="language-buttons">
      {languageOptions.map(item => <button key={item.code} type="button" title={item.name} aria-pressed={language === item.code} className={`language-button ${language === item.code ? "active" : ""}`} onClick={() => change(item.code)}>{item.label}</button>)}
    </div>
    <select className="language-select" aria-label="Choose language" value={language} onChange={event => change(event.target.value)}>
      {languageOptions.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
    </select>
  </div>;
}

export const languageOptions = [
  { code: "so", label: "SO", name: "Somali", dir: "ltr" },
  { code: "en", label: "EN", name: "English", dir: "ltr" },
  { code: "ar", label: "AR", name: "العربية", dir: "rtl" },
] as const;

export type LanguageOption = (typeof languageOptions)[number];
type StorageProvider = () => Pick<Storage, "getItem" | "setItem">;

export function normalizeLanguage(code: string | null | undefined): LanguageOption {
  return languageOptions.find(option => option.code === code) || languageOptions[0];
}

export function readLanguagePreference(storageProvider: StorageProvider): LanguageOption {
  try {
    return normalizeLanguage(storageProvider().getItem("kireeye-language"));
  } catch {
    return languageOptions[0];
  }
}

export function writeLanguagePreference(storageProvider: StorageProvider, code: string): LanguageOption {
  const selected = normalizeLanguage(code);
  try {
    storageProvider().setItem("kireeye-language", selected.code);
  } catch {
    // The language still applies to this page when browser storage is unavailable.
  }
  return selected;
}

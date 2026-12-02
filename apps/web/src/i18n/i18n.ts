import i18next, { type i18n } from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./locales/en.json";

/** English is the only locale in the MVP; every UI string is behind a key (story E13.4). */
export const DEFAULT_LOCALE = "en";
export const resources = { en: { translation: en } } as const;

export function createI18n(): i18n {
	const instance = i18next.createInstance();
	void instance.use(initReactI18next).init({
		lng: DEFAULT_LOCALE,
		fallbackLng: DEFAULT_LOCALE,
		resources,
		initAsync: false,
		interpolation: { escapeValue: false }, // React escapes already
		returnNull: false,
	});
	return instance;
}

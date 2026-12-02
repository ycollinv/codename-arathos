import { PASSWORD_MAX, PASSWORD_MIN, USERNAME_MAX, USERNAME_MIN } from "@arathos/shared";
import type { TFunction } from "i18next";

/** Client-side checks matching the server's rules, with translated messages. */
export function validateUsername(t: TFunction, value: string): string | undefined {
	const name = value.trim();
	if (name.length === 0) return t("validation.required");
	if (name.length < USERNAME_MIN) return t("validation.usernameTooShort", { min: USERNAME_MIN });
	if (name.length > USERNAME_MAX) return t("validation.usernameTooLong", { max: USERNAME_MAX });
	if (!/^[A-Za-z0-9._-]+$/.test(name)) return t("validation.usernameCharacters");
	return undefined;
}

export function validateNewPassword(t: TFunction, value: string): string | undefined {
	if (value.length === 0) return t("validation.required");
	if (value.length < PASSWORD_MIN) return t("validation.passwordTooShort", { min: PASSWORD_MIN });
	if (value.length > PASSWORD_MAX) return t("validation.passwordTooLong", { max: PASSWORD_MAX });
	return undefined;
}

export function validateRequired(t: TFunction, value: string): string | undefined {
	return value.length === 0 ? t("validation.required") : undefined;
}

/** The named text fields of a submitted form. */
export function formValues<K extends string>(
	form: HTMLFormElement,
	...names: K[]
): Record<K, string> {
	const data = new FormData(form);
	return Object.fromEntries(names.map((name) => [name, String(data.get(name) ?? "")])) as Record<
		K,
		string
	>;
}

import { useMutation } from "@tanstack/react-query";
import { useRef } from "react";
import { Button, Form } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../app/logger-context.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { TextInput } from "../components/TextInput.tsx";
import { ApiError } from "../lib/api.ts";
import { changePassword } from "../lib/auth.ts";
import { formValues, validateNewPassword, validateRequired } from "../lib/validation.ts";

/** Change my password (story E2.5); other sessions are signed out. */
export function Account() {
	const { t } = useTranslation();
	const logger = useLogger();
	const form = useRef<HTMLFormElement>(null);
	const mutation = useMutation({
		mutationFn: (body: { currentPassword: string; newPassword: string }) =>
			changePassword(body, logger.action("auth.password_change_submitted")),
		onSuccess: () => form.current?.reset(),
	});
	const wrongPassword =
		mutation.error instanceof ApiError && mutation.error.code === "auth.wrong_password";

	return (
		<>
			<h1>{t("account.title")}</h1>
			<h2>{t("account.changePassword")}</h2>
			<Form
				ref={form}
				validationErrors={wrongPassword ? { currentPassword: t("errors.auth.wrong_password") } : {}}
				onSubmit={(event) => {
					event.preventDefault();
					mutation.mutate(formValues(event.currentTarget, "currentPassword", "newPassword"));
				}}
			>
				<TextInput
					name="currentPassword"
					type="password"
					label={t("fields.currentPassword")}
					autoComplete="current-password"
					validate={(value) => validateRequired(t, value)}
				/>
				<TextInput
					name="newPassword"
					type="password"
					label={t("fields.newPassword")}
					autoComplete="new-password"
					validate={(value) => validateNewPassword(t, value)}
				/>
				{mutation.isError && !wrongPassword && <ErrorMessage error={mutation.error} />}
				{mutation.isSuccess && <p role="status">{t("account.passwordChanged")}</p>}
				<Button type="submit" isPending={mutation.isPending}>
					{t("account.submit")}
				</Button>
			</Form>
		</>
	);
}

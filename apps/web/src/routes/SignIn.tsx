import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearch } from "@tanstack/react-router";
import { Button, Form } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../app/logger-context.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { TextInput } from "../components/TextInput.tsx";
import { meQuery, safeRedirect, signIn } from "../lib/auth.ts";
import { formValues, validateRequired } from "../lib/validation.ts";

/** Sign-in (story E2.2). Wrong credentials get one generic message. */
export function SignIn() {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const router = useRouter();
	const search: { redirect?: string } = useSearch({ strict: false });

	const mutation = useMutation({
		mutationFn: (body: { username: string; password: string }) =>
			signIn(body, logger.action("auth.sign_in_submitted")),
		onSuccess: (user) => {
			queryClient.setQueryData(meQuery.queryKey, user);
			router.history.push(safeRedirect(search.redirect));
		},
	});

	return (
		<>
			<h1>{t("signIn.title")}</h1>
			<Form
				onSubmit={(event) => {
					event.preventDefault();
					mutation.mutate(formValues(event.currentTarget, "username", "password"));
				}}
			>
				<TextInput
					name="username"
					label={t("fields.username")}
					autoComplete="username"
					validate={(value) => validateRequired(t, value)}
				/>
				<TextInput
					name="password"
					type="password"
					label={t("fields.password")}
					autoComplete="current-password"
					validate={(value) => validateRequired(t, value)}
				/>
				{mutation.isError && <ErrorMessage error={mutation.error} />}
				<Button type="submit" isPending={mutation.isPending}>
					{t("signIn.submit")}
				</Button>
			</Form>
		</>
	);
}

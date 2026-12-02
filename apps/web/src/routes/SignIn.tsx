import type { PublicUser } from "@arathos/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearch } from "@tanstack/react-router";
import { Button, Form } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../app/logger-context.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { TextInput } from "../components/TextInput.tsx";
import { accountsQuery, safeRedirect, signIn, switchToAccount } from "../lib/auth.ts";
import { formValues, validateRequired } from "../lib/validation.ts";

/**
 * Sign-in (story E2.2), also used to add another account to this browser (ADR 0014).
 * Accounts already signed in here are offered first. Wrong credentials get one generic
 * message.
 */
export function SignIn() {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const router = useRouter();
	const search: { redirect?: string } = useSearch({ strict: false });

	const accounts = useQuery(accountsQuery);

	const continueAs = (user: PublicUser) => {
		switchToAccount(queryClient, user);
		router.history.push(safeRedirect(search.redirect));
	};

	const mutation = useMutation({
		mutationFn: (body: { username: string; password: string }) =>
			signIn(body, logger.action("auth.sign_in_submitted")),
		onSuccess: continueAs,
	});

	const signedIn = accounts.data?.accounts ?? [];

	return (
		<>
			<h1>{t("signIn.title")}</h1>
			{signedIn.length > 0 && (
				<section aria-labelledby="signed-in-accounts">
					<h2 id="signed-in-accounts">{t("signIn.signedInHere")}</h2>
					<ul>
						{signedIn.map((user) => (
							<li key={user.id}>
								<Button
									onPress={() => {
										logger.action("auth.account_chosen");
										continueAs(user);
									}}
								>
									{t("signIn.continueAs", { username: user.username })}
								</Button>
							</li>
						))}
					</ul>
					<h2>{t("signIn.addAccount")}</h2>
				</section>
			)}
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

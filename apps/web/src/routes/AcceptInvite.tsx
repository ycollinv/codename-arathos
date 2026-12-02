import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams, useRouter } from "@tanstack/react-router";
import { Button, Form } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../app/logger-context.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { Loading } from "../components/Loading.tsx";
import { TextInput } from "../components/TextInput.tsx";
import { ApiError } from "../lib/api.ts";
import { acceptInvite, checkInvite, switchToAccount } from "../lib/auth.ts";
import { formValues, validateNewPassword, validateUsername } from "../lib/validation.ts";

/** Sign-up from an invite link (story E2.1); used, expired and revoked links say so. */
export function AcceptInvite() {
	const { t } = useTranslation();
	const logger = useLogger();
	const queryClient = useQueryClient();
	const router = useRouter();
	const { token } = useParams({ strict: false }) as { token: string };

	const invite = useQuery({ queryKey: ["invite", token], queryFn: () => checkInvite(token) });
	const mutation = useMutation({
		mutationFn: (body: { username: string; password: string }) =>
			acceptInvite(token, body, logger.action("auth.sign_up_submitted")),
		// The new account is added to this browser; only this tab switches to it.
		onSuccess: (user) => {
			switchToAccount(queryClient, user);
			router.history.push("/");
		},
	});

	const usernameTaken =
		mutation.error instanceof ApiError && mutation.error.code === "auth.username_taken";

	return (
		<>
			<h1>{t("invite.title")}</h1>
			{invite.isPending && <Loading />}
			{invite.isError && <ErrorMessage error={invite.error} />}
			{invite.isSuccess && (
				<Form
					validationErrors={usernameTaken ? { username: t("errors.auth.username_taken") } : {}}
					onSubmit={(event) => {
						event.preventDefault();
						mutation.mutate(formValues(event.currentTarget, "username", "password"));
					}}
				>
					<p>{t("invite.intro")}</p>
					<TextInput
						name="username"
						label={t("fields.username")}
						autoComplete="username"
						validate={(value) => validateUsername(t, value)}
					/>
					<TextInput
						name="password"
						type="password"
						label={t("fields.newPassword")}
						autoComplete="new-password"
						validate={(value) => validateNewPassword(t, value)}
					/>
					{mutation.isError && !usernameTaken && <ErrorMessage error={mutation.error} />}
					<Button type="submit" isPending={mutation.isPending}>
						{t("invite.submit")}
					</Button>
				</Form>
			)}
		</>
	);
}

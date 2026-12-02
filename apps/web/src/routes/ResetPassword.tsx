import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { Button, Form } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { useLogger } from "../app/logger-context.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { Loading } from "../components/Loading.tsx";
import { TextInput } from "../components/TextInput.tsx";
import { checkResetLink, submitResetLink } from "../lib/admin.ts";
import { formValues, validateNewPassword } from "../lib/validation.ts";

/** Sets a new password from an admin's one-time link (story E1.4). */
export function ResetPassword() {
	const { t } = useTranslation();
	const logger = useLogger();
	const { token } = useParams({ strict: false }) as { token: string };
	const link = useQuery({ queryKey: ["reset", token], queryFn: () => checkResetLink(token) });
	const mutation = useMutation({
		mutationFn: (password: string) =>
			submitResetLink(token, password, logger.action("auth.password_reset_submitted")),
	});

	return (
		<>
			<h1>{t("reset.title")}</h1>
			{link.isPending && <Loading />}
			{link.isError && <ErrorMessage error={link.error} />}
			{mutation.isSuccess && (
				<>
					<p role="status">{t("reset.done")}</p>
					<Link to="/sign-in">{t("reset.signIn")}</Link>
				</>
			)}
			{link.isSuccess && !mutation.isSuccess && (
				<Form
					onSubmit={(event) => {
						event.preventDefault();
						mutation.mutate(formValues(event.currentTarget, "password").password);
					}}
				>
					<p>{t("reset.intro", { username: link.data.username })}</p>
					<TextInput
						name="password"
						type="password"
						label={t("fields.newPassword")}
						autoComplete="new-password"
						validate={(value) => validateNewPassword(t, value)}
					/>
					{mutation.isError && <ErrorMessage error={mutation.error} />}
					<Button type="submit" isPending={mutation.isPending}>
						{t("reset.submit")}
					</Button>
				</Form>
			)}
		</>
	);
}

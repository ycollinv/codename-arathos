import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

/** 404 state (story E12.3). */
export function NotFound() {
	const { t } = useTranslation();
	return (
		<>
			<h1>{t("notFound.title")}</h1>
			<p>{t("notFound.body")}</p>
			<Link to="/">{t("notFound.home")}</Link>
		</>
	);
}

import { useState } from "react";
import { Button } from "react-aria-components";
import { useTranslation } from "react-i18next";
import { TextInput } from "./TextInput.tsx";

interface OneTimeLinkProps {
	label: string;
	link: string;
	/** Says the link is shown once, and for how long it works. */
	note: string;
}

/** A link shown once (an invite or a reset link), with a copy button. */
export function OneTimeLink({ label, link, note }: OneTimeLinkProps) {
	const { t } = useTranslation();
	const [copied, setCopied] = useState(false);
	return (
		<section>
			<TextInput label={label} value={link} isReadOnly />
			<p>{note}</p>
			<Button
				onPress={async () => {
					await navigator.clipboard.writeText(link);
					setCopied(true);
				}}
			>
				{t("oneTimeLink.copy")}
			</Button>
			{copied && <p role="status">{t("oneTimeLink.copied")}</p>}
		</section>
	);
}

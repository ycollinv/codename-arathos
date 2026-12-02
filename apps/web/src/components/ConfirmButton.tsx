import type { ReactNode } from "react";
import { Button, Dialog, DialogTrigger, Heading, Modal } from "react-aria-components";
import { useTranslation } from "react-i18next";

interface ConfirmButtonProps {
	/** The button that opens the confirmation. */
	children: ReactNode;
	title: string;
	body: string;
	confirmLabel: string;
	onConfirm: () => void;
	isPending?: boolean;
}

/** A button that asks before acting (UI states: confirmations). */
export function ConfirmButton({
	children,
	title,
	body,
	confirmLabel,
	onConfirm,
	isPending,
}: ConfirmButtonProps) {
	const { t } = useTranslation();
	return (
		<DialogTrigger>
			<Button isPending={isPending ?? false}>{children}</Button>
			<Modal>
				<Dialog role="alertdialog">
					{({ close }) => (
						<>
							<Heading slot="title">{title}</Heading>
							<p>{body}</p>
							<Button onPress={close}>{t("common.cancel")}</Button>{" "}
							<Button
								onPress={() => {
									close();
									onConfirm();
								}}
							>
								{confirmLabel}
							</Button>
						</>
					)}
				</Dialog>
			</Modal>
		</DialogTrigger>
	);
}

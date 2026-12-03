import { useRef, useState } from "react";
import { Input, TextField } from "react-aria-components";

/**
 * A text field for live widgets: it keeps what you type, and saves when you press Enter or
 * leave it, only if the text changed. Remount it (with a key) to take a newer saved value.
 */
export function SavingField({
	label,
	value,
	maxLength,
	onSave,
}: {
	label: string;
	value: string;
	maxLength: number;
	onSave: (text: string) => void;
}) {
	const [text, setText] = useState(value);
	const saved = useRef(value);
	const save = () => {
		if (text === saved.current) return;
		saved.current = text;
		onSave(text);
	};
	return (
		<TextField
			aria-label={label}
			value={text}
			onChange={setText}
			maxLength={maxLength}
			onBlur={save}
			onKeyDown={(event) => {
				if (event.key === "Enter") save();
			}}
		>
			<Input />
		</TextField>
	);
}

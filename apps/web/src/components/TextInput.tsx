import { FieldError, Input, Label, TextField, type TextFieldProps } from "react-aria-components";

interface TextInputProps extends Omit<TextFieldProps, "children"> {
	label: string;
}

/** A labelled text field with its error message; unstyled until the Figma pass. */
export function TextInput({ label, ...props }: TextInputProps) {
	return (
		<TextField {...props}>
			<Label>{label}</Label>
			<Input />
			<FieldError />
		</TextField>
	);
}

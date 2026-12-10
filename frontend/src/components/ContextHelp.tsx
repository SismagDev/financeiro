import { useId, useState, type ReactNode } from "react";
import "./ContextHelp.css";

type Props = {
    title: string;
    helpLabel?: string;
    as?: "h1" | "h2" | "h3" | "div";
    icon?: ReactNode;
    control?: ReactNode;
    children: ReactNode;
};

export function ContextHelp({ title, helpLabel = title, as: Heading = "h3", icon, control, children }: Props) {
    const [open, setOpen] = useState(false);
    const id = useId();

    return <>
        <Heading className="context-help-heading" aria-labelledby={control ? undefined : id + "-title"}>
            {control ?? <>{icon}<span id={id + "-title"}>{title}</span></>}
            <button type="button" className="context-help-button" aria-label={"Ajuda: " + helpLabel}
                aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}
                onKeyDown={event => {
                    if (event.key === "Escape" && open) {
                        event.preventDefault();
                        event.stopPropagation();
                        setOpen(false);
                    }
                }}>
                <span aria-hidden="true">?</span>
            </button>
        </Heading>
        <div id={id} className="context-help-content" hidden={!open}>{children}</div>
    </>;
}

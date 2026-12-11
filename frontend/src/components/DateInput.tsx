import { useEffect, useRef, useState, type ComponentProps } from "react";

export function DateInput({ value, defaultValue, onChange, ...props }: ComponentProps<"input">) {
    const input = useRef<HTMLInputElement>(null);
    const [empty, setEmpty] = useState(!defaultValue);
    const controlled = value !== undefined;
    useEffect(() => {
        const form = input.current?.form;
        if (controlled || !form) return;
        const reset = () => requestAnimationFrame(() => { if (input.current) setEmpty(!input.current.value); });
        form.addEventListener("reset", reset);
        return () => form.removeEventListener("reset", reset);
    }, [controlled]);
    return <input {...props} ref={input} type="date" value={value} defaultValue={defaultValue}
        data-empty={controlled ? !value : empty}
        onChange={event => { if (!controlled) setEmpty(!event.currentTarget.value); onChange?.(event); }} />;
}

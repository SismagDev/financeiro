import { Icon } from "./Icon";
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { ComboboxColumn, ComboboxOption, OptionLoader } from "../types";

type Props = {
    options: ComboboxOption[];
    name?: string;
    value?: string;
    multiple?: { values: string[]; onChange: (values: string[]) => void };
    defaultValue?: string;
    onChange?: (value: string) => void;
    required?: boolean;
    disabled?: boolean;
    allowCustom?: boolean;
    placeholder?: string;
    label?: string;
    maxLength?: number;
    onCreate?: (query: string) => void;
    filterOption?: (value: string, query: string) => boolean;
    emptyLabel?: string;
    source?: string;
    loadOptions?: OptionLoader;
    columns?: ComboboxColumn[];
};

export function Combobox({ options, name, value, multiple, defaultValue = "", onChange, required, disabled,
    allowCustom, placeholder = "Selecione uma opção", label, maxLength, onCreate, filterOption, emptyLabel = "Não selecionado", source, loadOptions, columns }: Props) {
    const id = useId();
    const input = useRef<HTMLInputElement>(null);
    const root = useRef<HTMLDivElement>(null);
    const results = useRef<HTMLDivElement>(null);
    const [selected, setSelected] = useState(defaultValue);
    const [query, setQuery] = useState<string | null>(null);
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(-1);
    const [remote, setRemote] = useState<{ key: string; options: ComboboxOption[]; page: number; hasMore: boolean; columns?: ComboboxColumn[] } | null>(null);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const [retry, setRetry] = useState(0);
    const [requestedPage, setRequestedPage] = useState(1);
    const remoteKey = JSON.stringify([source, query ?? ""]);
    const optionColumns = columns ?? remote?.columns;
    const multi = Boolean(multiple);
    const columnCount = optionColumns?.length ?? 0;
    useLayoutEffect(() => {
        const list = results.current, control = input.current;
        if (!open || disabled || !list || !control) return;
        // A camada nativa ultrapassa overflow e modais sem retirar a lista do formulário.
        list.showPopover();
        const position = () => {
            const rect = control.getBoundingClientRect();
            const viewport = window.visualViewport;
            const scale = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
            const left = (viewport?.offsetLeft ?? 0) + 16;
            const top = (viewport?.offsetTop ?? 0) + 16;
            const right = (viewport?.offsetLeft ?? 0) + (viewport?.width ?? window.innerWidth) - 16;
            const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 24;
            const columnWidth = Math.max(columnCount * 150, multi ? 260 : 0) * scale;
            const width = Math.min(Math.max(rect.width, columnWidth), Math.max(0, right - left));
            list.style.width = `${width / scale}px`;
            const below = Math.max(0, bottom - rect.bottom - 5);
            const above = Math.max(0, rect.top - top - 5);
            const desired = Math.min(480 * scale, (list.scrollHeight + 2) * scale);
            const upwards = below < desired && above > below;
            const height = Math.min(desired, upwards ? above : below);
            list.style.maxHeight = `${height / scale}px`;
            list.style.left = `${Math.max(left, Math.min(rect.left, right - width)) / scale}px`;
            list.style.top = `${Math.max(top, Math.min(upwards ? rect.top - 5 - Math.min(height, (list.scrollHeight + 2) * scale) : rect.bottom + 5, bottom - height)) / scale}px`;
        };
        position();
        const resize = new ResizeObserver(position);
        resize.observe(control);
        resize.observe(document.documentElement);
        const content = new MutationObserver(position);
        content.observe(list, { childList: true, subtree: true, characterData: true });
        window.addEventListener("resize", position);
        document.addEventListener("scroll", position, true);
        window.visualViewport?.addEventListener("resize", position);
        window.visualViewport?.addEventListener("scroll", position);
        return () => {
            resize.disconnect(); content.disconnect();
            window.removeEventListener("resize", position);
            document.removeEventListener("scroll", position, true);
            window.visualViewport?.removeEventListener("resize", position);
            window.visualViewport?.removeEventListener("scroll", position);
            list.hidePopover();
        };
    }, [open, disabled, columnCount, multi]);
    useLayoutEffect(() => {
        const list = results.current, option = list?.querySelector<HTMLElement>(".active");
        if (!list || !option) return;
        const bounds = list.getBoundingClientRect(), item = option.getBoundingClientRect();
        const scale = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
        if (item.bottom > bounds.bottom) list.scrollTop += (item.bottom - bounds.bottom) / scale;
        else if (item.top < bounds.top) list.scrollTop += (item.top - bounds.top) / scale;
    }, [active, open]);
    useEffect(() => {
        if (!open || !source || !loadOptions) return;
        let active = true;
        const timer = window.setTimeout(() => {
            setPending(true); setError("");
            void loadOptions(source, query ?? "", requestedPage).then(result => {
                if (!active) return;
                setRemote(previous => {
                    const prior = requestedPage > 1 && previous?.key === remoteKey ? previous.options : [];
                    const optionsById = new Map([...prior, ...result.options].map(option => [option[0], option]));
                    return { key: remoteKey, page: requestedPage, hasMore: result.hasMore, columns: result.columns, options: [...optionsById.values()] };
                });
            }).catch(error => { if (active) setError(error instanceof Error ? error.message : "Não foi possível carregar opções."); })
                .finally(() => { if (active) setPending(false); });
        }, 200);
        return () => { active = false; window.clearTimeout(timer); };
    }, [open, source, loadOptions, query, requestedPage, remoteKey, retry]);
    useEffect(() => {
        if (!open) return;
        const close = () => { setOpen(false); setQuery(null); setRequestedPage(1); setActive(-1); };
        const outside = (event: Event) => {
            if (event.target instanceof Node && !root.current?.contains(event.target)) close();
        };
        // No toque, um botão pode não receber foco. O blur sem destino não significa saída da lista.
        document.addEventListener("pointerdown", outside, true);
        document.addEventListener("focusin", outside, true);
        window.addEventListener("blur", close);
        return () => {
            document.removeEventListener("pointerdown", outside, true);
            document.removeEventListener("focusin", outside, true);
            window.removeEventListener("blur", close);
        };
    }, [open]);
    const current = multiple ? multiple.values[0] ?? "" : value ?? selected;
    const available = source && loadOptions ? (remote?.key === remoteKey ? remote.options : []) : options;
    const loadingOptions = pending || Boolean(source && loadOptions && remote?.key !== remoteKey && !error);
    const selectedLabel = multiple && multiple.values.length > 1 ? `${multiple.values.length} selecionados` :
        [...options, ...(remote?.options || [])].find(([key]) => key === current)?.[1]
        ?? (allowCustom || !current ? current : "Opção não localizada");
    const search = (query ?? "").trim().toLocaleLowerCase("pt-BR");
    const matches = available.filter(([key, text, cells]) => source && loadOptions ? true : filterOption ? filterOption(key, query ?? "") :
        [text, ...(cells ?? [])].some(part => part.toLocaleLowerCase("pt-BR").includes(search)));
    const columnStyle = optionColumns ? { "--combobox-columns": optionColumns.map(column => `minmax(0, ${column.weight}fr)`).join(" ") } as CSSProperties : undefined;
    function change(next: string) { setSelected(next); onChange?.(next); }
    function choose(next: string) {
        input.current?.setCustomValidity(""); input.current?.focus();
        if (multiple) {
            const { values, onChange } = multiple;
            onChange(!next ? [] : values.includes(next) ? values.filter(key => key !== next) : [...values, next]);
            if (next) return;
        } else change(next);
        setQuery(null); setRequestedPage(1); setOpen(false); setActive(-1);
    }
    function keyboard(event: KeyboardEvent<HTMLInputElement>) {
        if (event.key === "Escape" && open) { event.preventDefault(); setActive(-1); input.current?.setCustomValidity(""); setOpen(false); setQuery(null); setRequestedPage(1); }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault(); setOpen(true);
            setActive(index => Math.max(0, Math.min(matches.length - 1, index + (event.key === "ArrowDown" ? 1 : -1))));
        }
        if (event.key === "Enter" && open) {
            event.preventDefault();
            if (query && !matches.length && loadingOptions && !allowCustom) return;
            if (matches[active]) choose(matches[active][0]);
            else if (!allowCustom && matches.length) choose(matches[0][0]);
            else { setOpen(false); setQuery(null); setActive(-1); setRequestedPage(1); }
        }
    }
    return <div ref={root} className="combobox">
        {name && <input type="hidden" name={name} value={current} disabled={disabled} />}
        <div className="combobox-control">
            <input ref={input} type="search" id={id} role="combobox" aria-label={label} aria-expanded={open}
                aria-controls={id + "-results"} aria-autocomplete="list"
                aria-activedescendant={open && matches[active] ? id + "-option-" + active : undefined}
                autoComplete="off" placeholder={multiple && open ? "Buscar..." : placeholder} disabled={disabled} required={required}
                maxLength={maxLength} value={query ?? (multiple && open ? "" : selectedLabel)}
                onFocus={() => { setOpen(true); setRequestedPage(1); setActive(-1); }} onClick={() => setOpen(true)} onKeyDown={keyboard}
                onChange={event => {
                    setQuery(event.target.value); setRequestedPage(1); setOpen(true); setActive(-1);
                    if (multiple) return;
                    // Apenas valores livres podem ser enviados sem escolher uma sugestão.
                    change(allowCustom ? event.target.value : "");
                    event.currentTarget.setCustomValidity(!allowCustom && event.target.value ? "Selecione uma opção da lista." : "");
                }} onBlur={event => event.currentTarget.setCustomValidity("")} />
            {(multiple ? query || selectedLabel : query ?? selectedLabel) && !disabled && <button type="button" className="search-clear combobox-clear" aria-label={"Limpar " + (label || "seleção")}
                onClick={() => {
                    if (multiple && query) { setQuery(""); setRequestedPage(1); setActive(-1); input.current?.focus(); }
                    else choose("");
                }}><Icon name="close" size={15} /></button>}
            <button type="button" className="combobox-toggle" aria-label={"Abrir opções: " + (label || placeholder)} disabled={disabled}
                onClick={() => { input.current?.focus(); setQuery(null); setActive(-1); setRequestedPage(1); setOpen(!open); }}><Icon name="chevron" size={23} /></button>
        </div>
        {open && !disabled && <div ref={results} popover="manual" className="combobox-results" style={columnStyle}>
            {optionColumns && matches.some(([, , cells]) => cells) && <div className="combobox-column-row combobox-column-heading" aria-hidden="true">
                {optionColumns.map(column => <span key={column.label}>{column.label}</span>)}
            </div>}
            <div id={id + "-results"} role="listbox" aria-multiselectable={multi || undefined} aria-label={label || placeholder}>
                {!required && <button type="button" role="option" aria-selected={!current} onClick={() => choose("")}>{emptyLabel}</button>}
                {matches.map(([key, text, cells], index) => {
                    const row = optionColumns && cells ? optionColumns.map((column, index) => ({ label: column.label, value: cells[index] || "—" })) : undefined;
                    return <button type="button" role="option" aria-selected={multiple ? multiple.values.includes(key) : current === key}
                        aria-label={row ? text : undefined} aria-description={row?.map(cell => `${cell.label}: ${cell.value}`).join(" · ")}
                        className={[index === active ? "active" : "", row ? "combobox-column-row" : ""].filter(Boolean).join(" ")}
                        id={id + "-option-" + index} key={key} onMouseDown={multi ? event => event.preventDefault() : undefined} onClick={() => choose(key)}>
                        {row ? row.map(cell => <span key={cell.label}>{cell.value}</span>) : text}
                    </button>;
                })}
            </div>
            {loadingOptions && <span role="status">Carregando...</span>}
            {error && <button type="button" onClick={() => setRetry(value => value + 1)}>{error} Tentar novamente</button>}
            {remote?.key === remoteKey && remote.hasMore && <button type="button" disabled={pending} onClick={() => setRequestedPage(remote.page + 1)}>Carregar mais opções</button>}
            {!loadingOptions && !error && !matches.length && <span>{allowCustom ? "Nova descrição: continue digitando para cadastrar." : "Nenhuma opção encontrada."}</span>}
            {!loadingOptions && !error && !matches.length && onCreate && <button type="button" className="icon-label" onClick={() => { onCreate(query ?? ""); input.current?.setCustomValidity(""); setQuery(null); setOpen(false); }}><Icon name="plus" size={16} /> Adicionar cliente</button>}
        </div>}
    </div>;
}

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { CloseIcon } from '@kiwi-search/app/icons';
import { addDomains } from '@kiwi-search/protocol';
import type { ConfirmLayout } from '@/lib/sourceConfirm';
import { t } from '@kiwi-search/app/i18n';

/** An on/off switch. Used instead of a checkbox where the change takes effect at once. */
export function Switch({ checked, onChange, label, disabled, id }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean; id?: string }) {
  return (
    <button id={id} type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" disabled={disabled} onClick={() => onChange(!checked)}>
      <span className="switch-knob" />
    </button>
  );
}

/** A switch with its words beside it; the words toggle it too. */
export function SwitchRow({ checked, onChange, title, hint, disabled }: { checked: boolean; onChange: (next: boolean) => void; title: string; hint?: ReactNode; disabled?: boolean }) {
  const id = useId();
  return (
    <div className={disabled ? 'switch-row disabled' : 'switch-row'}>
      <Switch id={id} checked={checked} onChange={onChange} label={title} disabled={disabled} />
      <div>
        <label htmlFor={id}><strong>{title}</strong></label>
        {hint && <p>{hint}</p>}
      </div>
    </div>
  );
}

/** A few exclusive choices side by side, for a setting that changes what the controls under it are. */
export function Segmented<T extends string>({ label, value, options, onChange, stacked }: { label: string; value: T; options: { value: T; label: string }[]; stacked?: boolean | 'narrow'; onChange: (next: T) => void }) {
  return (
    <div className={stacked === 'narrow' ? 'segmented segmented-stacked-narrow' : stacked ? 'segmented segmented-stacked' : 'segmented'} role="radiogroup" aria-label={label} aria-orientation={stacked === true ? 'vertical' : undefined}>
      {options.map((option, index) => (
        <button key={option.value} type="button" role="radio" aria-checked={option.value === value} tabIndex={option.value === value || (!options.some((item) => item.value === value) && index === 0) ? 0 : -1} className="seg" onClick={() => onChange(option.value)} onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : (index + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length;
          onChange(options[next].value);
          event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
        }}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, wide, children }: { label: string; hint?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <label className={wide ? 'field field-wide' : 'field'}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

/**
 * A number the user types. A value outside the range, or half a number, never reaches the settings (autosave would store
 * it); leaving the field puts the last good value back.
 */
export function NumberField({ label, hint, value, min, max, step, onChange }: { label: string; hint?: ReactNode; value: number; min: number; max?: number; step?: number; onChange: (next: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <Field label={label} hint={hint}>
      <input
        type="number"
        inputMode="decimal"
        value={text}
        min={min}
        max={max}
        step={step}
        onChange={(event) => {
          setText(event.target.value);
          const next = Number(event.target.value);
          if (event.target.value.trim() !== '' && Number.isFinite(next) && next >= min && (max === undefined || next <= max)) onChange(next);
        }}
        onBlur={() => setText(String(value))}
      />
    </Field>
  );
}

/** A key or token: hidden by default, with a button to look at what was typed. */
export function SecretInput({ value, onChange, placeholder, label, onFocus }: { value: string; onChange: (next: string) => void; placeholder?: string; label: string; onFocus?: () => void }) {
  const [shown, setShown] = useState(false);
  return (
    <span className="secret">
      <input type={shown ? 'text' : 'password'} aria-label={label} value={value} placeholder={placeholder} autoComplete="off" spellCheck={false} onChange={(event) => onChange(event.target.value)} onFocus={onFocus} />
      <button type="button" className="secret-toggle" aria-pressed={shown} onClick={() => setShown(!shown)}>
        {shown ? t('options.controls.hide') : t('options.controls.show')}
      </button>
    </span>
  );
}

/** A list of host names as removable tags. Enter, comma or space adds; a pasted list is split; "https://www.a.com/x" becomes "a.com". */
export function DomainInput({ label, values, onChange, placeholder }: { label: string; values: string[]; onChange: (next: string[]) => void; placeholder: string }) {
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState('');
  function commit(text: string) {
    if (!text.trim()) return;
    const { list, rejected } = addDomains(values, text);
    if (list.length !== values.length) onChange(list);
    setDraft(rejected.join(' '));
    setProblem(rejected.length ? t('options.controls.notDomain', { domains: rejected.join(t('options.listSeparator')) }) : '');
  }
  return (
    <div className="tags-field">
      <span className="tags-label" id={`tags-${label}`}>
        {label}
      </span>
      <div className="tags" onClick={(event) => (event.currentTarget.querySelector('input') as HTMLInputElement | null)?.focus()}>
        {values.map((value) => (
          <span className="tag-chip" key={value}>
            {value}
            <button type="button" aria-label={t('options.controls.removeDomain', { domain: value })} onClick={() => onChange(values.filter((v) => v !== value))}>
              <CloseIcon />
            </button>
          </span>
        ))}
        <input
          aria-labelledby={`tags-${label}`}
          value={draft}
          placeholder={values.length ? '' : placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (['Enter', ',', ' ', '，'].includes(event.key) && draft.trim()) { // i18n-ignore (data, not interface text)
              event.preventDefault();
              commit(draft);
            } else if (event.key === 'Backspace' && !draft && values.length) {
              onChange(values.slice(0, -1));
            }
          }}
          onPaste={(event) => {
            event.preventDefault();
            commit(draft + ' ' + event.clipboardData.getData('text'));
          }}
          onBlur={() => commit(draft)}
        />
      </div>
      {problem && (
        <small role="alert" className="problem">
          {problem}
        </small>
      )}
    </div>
  );
}

/** A list of short sentences (the user's own filter rules), one per row, added with Enter. */
export function RuleList({ label, values, onChange, placeholder }: { label: string; values: string[]; onChange: (next: string[]) => void; placeholder: string }) {
  const [draft, setDraft] = useState('');
  function add() {
    const text = draft.trim();
    if (text && !values.includes(text)) onChange([...values, text]);
    setDraft('');
  }
  return (
    <div className="rules">
      <span className="tags-label">{label}</span>
      {values.length > 0 && (
        <ul>
          {values.map((value) => (
            <li key={value}>
              <span>{value}</span>
              <button type="button" aria-label={t('options.controls.deleteRule', { rule: value })} onClick={() => onChange(values.filter((v) => v !== value))}>
                <CloseIcon />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="rules-add">
        <input
          aria-label={label}
          value={draft}
          placeholder={placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              add();
            }
          }}
        />
        <button type="button" className="btn" disabled={!draft.trim()} onClick={add}>
          {t('options.controls.add')}
        </button>
      </div>
    </div>
  );
}

/** A modal "are you sure?". Escape, a click on the backdrop and the cancel button all close it without confirming; focus starts on cancel. */
export function ConfirmDialog({ title, confirmLabel, cancelLabel, primary = 'confirm', holdMs = 0, step, layout = 'end', onConfirm, onCancel, children }: {
  title: string; confirmLabel: string; onConfirm: () => void; onCancel: () => void; children: ReactNode;
  cancelLabel?: string;
  /** The highlighted button. */
  primary?: 'confirm' | 'cancel';
  /** Keep the confirm button disabled this long after the dialog (or a new `step`) appears. */
  holdMs?: number;
  /** Changes when the same dialog asks its next question: focus goes back to cancel and the hold starts again. */
  step?: number;
  layout?: ConfirmLayout;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [held, setHeld] = useState(holdMs > 0);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  useEffect(() => {
    cancelRef.current?.focus();
    if (holdMs <= 0) { setHeld(false); return; }
    setHeld(true);
    const timer = window.setTimeout(() => setHeld(false), holdMs);
    return () => window.clearTimeout(timer);
  }, [step, holdMs]);
  // The buttons are in the page in the order they are drawn, so the keyboard goes through them as the eye does.
  const cancel = (
    <button key="cancel" ref={cancelRef} type="button" className={primary === 'cancel' ? 'btn btn-primary' : 'btn'} onClick={() => ref.current?.close()}>
      {cancelLabel ?? t('options.controls.cancel')}
    </button>
  );
  const confirm = (
    <button key="confirm" type="button" className={primary === 'confirm' ? 'btn btn-primary' : 'btn'} disabled={held} onClick={onConfirm}>
      {confirmLabel}
    </button>
  );
  return (
    <dialog ref={ref} className="confirm" aria-labelledby="confirm-title" onClose={onCancel} onClick={(event) => event.target === ref.current && ref.current.close()}>
      <div className="confirm-body">
        <h2 id="confirm-title">{title}</h2>
        <p>{children}</p>
        <div className="confirm-actions" data-layout={layout}>
          {layout === 'start' ? <>{confirm}{cancel}</> : <>{cancel}{confirm}</>}
        </div>
      </div>
    </dialog>
  );
}

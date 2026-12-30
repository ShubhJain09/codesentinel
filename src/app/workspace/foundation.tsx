import * as Dialog from '@radix-ui/react-dialog';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { useRef, type ComponentPropsWithoutRef, type ReactElement, type ReactNode, type RefObject } from 'react';
import { SEVERITY_LABEL, SEVERITY_ORDER, type Severity } from '../../data/rules';
import { STATUS_LABEL, type ReviewStatus } from '../../lib/store';

export function IconButton({ className = '', ...props }: ComponentPropsWithoutRef<'button'>) {
  return <button type="button" className={`cs-icon-button ${className}`} {...props} />;
}

export function WorkspaceMenu({ trigger, children, label, align = 'end', className = '' }: {
  trigger: ReactElement;
  children: ReactNode;
  label: string;
  align?: 'start' | 'end';
  className?: string;
}) {
  return <Menu.Root modal={false}>
    <Menu.Trigger asChild>{trigger}</Menu.Trigger>
    <Menu.Content className={`cs-portal cs-menu ${className}`} aria-label={label}
      align={align} sideOffset={9} collisionPadding={12}>{children}</Menu.Content>
  </Menu.Root>;
}

export function SeverityBars({ severity, label = false }: { severity: Severity; label?: boolean }) {
  const active = 4 - SEVERITY_ORDER.indexOf(severity);
  return <>
    <span aria-hidden="true" className="cs-severity-bars" data-severity={severity}>
      {[5, 7, 9, 11].map((height, index) => <span key={height} style={{ height }} data-filled={index < active} />)}
    </span>
    {label && SEVERITY_LABEL[severity]}
  </>;
}

export function DecisionLabel({ status }: { status: ReviewStatus }) {
  return <span className="cs-review-label"><span aria-hidden="true" data-review={status} />{STATUS_LABEL[status]}</span>;
}

export type LedgerItem = { label: string; value: ReactNode };
export function Ledger({ items }: { items: readonly LedgerItem[] }) {
  return <dl className="cs-ledger">{items.map(({ label, value }) => <div key={label}>
    <dt>{label}</dt><dd>{value}</dd>
  </div>)}</dl>;
}

export function Confirmation({title, description, confirmLabel='Confirm', onConfirm, onCancel, returnFocus}: {
  title:string; description:string; confirmLabel?:string; onConfirm:()=>void; onCancel:()=>void;
  returnFocus?:RefObject<HTMLElement|null>;
}) {
  const trigger=useRef(document.activeElement);
  return <Dialog.Root open onOpenChange={open=>{if(!open)onCancel();}}>
    <Dialog.Portal><Dialog.Overlay className="cs-veil"/><Dialog.Content className="cs-portal cs-palette cs-account-dialog" onCloseAutoFocus={event=>{
      const target=trigger.current instanceof HTMLElement&&trigger.current.isConnected?trigger.current:returnFocus?.current;
      if(target instanceof HTMLElement) {
        event.preventDefault();
        target.focus();
      }
    }}>
      <Dialog.Title>{title}</Dialog.Title><Dialog.Description>{description}</Dialog.Description>
      <div><Dialog.Close asChild><button type="button" className="cs-button">Cancel</button></Dialog.Close>
        <button type="button" className="cs-button cs-button-primary" onClick={onConfirm}>{confirmLabel}</button></div>
    </Dialog.Content></Dialog.Portal>
  </Dialog.Root>;
}

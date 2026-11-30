export type UiPrimitiveValue = string | number;

export type UiControlSize = 'md' | 'sm' | 'compact';

export interface UiSelectOption<T extends UiPrimitiveValue = string> {
  value: T;
  label: string;
  meta?: string;
  description?: string;
  disabled?: boolean;
}

export interface UiSegmentOption<T extends UiPrimitiveValue = string> {
  value: T;
  label: string;
  disabled?: boolean;
  id?: string;
}

export interface UiRadioOption<T extends UiPrimitiveValue = string> {
  value: T;
  label: string;
  meta?: string;
  active?: boolean;
  disabled?: boolean;
}

export interface PopoverRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
  width: number;
  height: number;
}

export interface PopoverLayout {
  placement: 'bottom' | 'top';
  top?: number;
  bottom?: number;
  left: number;
  minWidth: number;
  maxWidth: number;
  maxHeight: number;
}

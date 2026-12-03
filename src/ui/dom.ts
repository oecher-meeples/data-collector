export type Child = Node | string | null | false | undefined;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children.filter((c): c is Node | string => !!c || c === ''));
  return element;
}

export function button(label: string, onClick: () => void, className = '', disabled = false): HTMLButtonElement {
  return h('button', { type: 'button', className, onclick: onClick, disabled }, label);
}

export const row = (...children: Child[]): HTMLDivElement => h('div', { className: 'row' }, ...children);

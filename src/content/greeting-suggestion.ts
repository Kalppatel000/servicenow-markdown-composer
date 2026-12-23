/**
 * Greeting Suggestion
 *
 * Gmail-style ghost text for an empty editor: "Hi @[Contact Name],".
 * Tab accepts it; any edit to the document dismisses it. The suggestion lives in
 * editor state only (never in the document), so it can't leak into drafts,
 * the preview, or inserted content unless the user accepts it.
 */

import { EditorView, Decoration, DecorationSet, WidgetType, keymap } from '@codemirror/view';
import { Extension, Prec, StateEffect, StateField } from '@codemirror/state';

/** Text appended after the greeting line when accepted: blank line, then the cursor. */
const GREETING_TRAILER = '\n\n';

/** Effect that sets (string) or clears (null) the suggested greeting line. */
export const setGreetingEffect = StateEffect.define<string | null>();

/**
 * Build the greeting line for a contact, using the same `@[Full Name]` format
 * the @mention autocomplete inserts so ServiceNow resolves it identically.
 */
export function buildGreetingLine(contactName: string): string {
  return `Hi @[${contactName}],`;
}

class GreetingWidget extends WidgetType {
  constructor(private readonly greeting: string) {
    super();
  }

  eq(other: GreetingWidget): boolean {
    return other.greeting === this.greeting;
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = 'cm-greeting-ghost';
    wrap.setAttribute('aria-hidden', 'true');

    // textContent only — the contact name comes from the ServiceNow API
    const label = document.createElement('span');
    label.textContent = this.greeting;

    const hint = document.createElement('kbd');
    hint.className = 'cm-greeting-hint';
    hint.textContent = 'Tab';

    wrap.append(label, hint);
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

/**
 * Holds the active greeting line, or null. Only ever non-null while the document
 * is empty: a suggestion set on a non-empty doc is ignored, and any document change
 * clears it (so it stays gone once the user starts their own draft).
 */
const greetingField = StateField.define<string | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setGreetingEffect)) {
        return effect.value !== null && tr.newDoc.length === 0 ? effect.value : null;
      }
    }
    return tr.docChanged ? null : value;
  },
  provide: field =>
    EditorView.decorations.from(field, (greeting): DecorationSet =>
      greeting
        ? Decoration.set([Decoration.widget({ widget: new GreetingWidget(greeting), side: 1 }).range(0)])
        : Decoration.none
    )
});

/**
 * CodeMirror extension: ghost-text greeting accepted with Tab.
 * Tab falls through to its default behavior whenever no suggestion is showing.
 *
 * @param onAccept Called after the user accepts the suggestion (e.g. analytics).
 */
export function greetingSuggestion(onAccept?: () => void): Extension {
  return [
    greetingField,
    Prec.high(keymap.of([{
      key: 'Tab',
      run: (view: EditorView): boolean => {
        const greeting = view.state.field(greetingField);
        if (!greeting || view.state.doc.length > 0) return false;

        const insert = greeting + GREETING_TRAILER;
        view.dispatch({
          changes: { from: 0, insert },
          selection: { anchor: insert.length },
          // 'input' user event so autosave and the first-keystroke Preview switch treat this as typing
          userEvent: 'input.complete'
        });
        onAccept?.();
        return true;
      }
    }]))
  ];
}

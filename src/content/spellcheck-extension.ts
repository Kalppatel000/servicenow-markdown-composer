/**
 * Spell Check & Grammar Extension for CodeMirror 6
 *
 * Integrates the custom offline spell check engine with CM6's lint framework.
 * Uses a Compartment for dynamic on/off toggle without recreating the editor.
 *
 * Spelling errors → red wavy underline with up to 5 suggestions + "Add to dictionary"
 * Grammar errors  → yellow wavy underline with replacement action
 */

import { Extension, Compartment } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { linter, Diagnostic, forceLinting, Action } from '@codemirror/lint';
import {
  checkText,
  addToCustomDictionary,
  destroyEngine,
  SpellCheckResult
} from './spellcheck-engine';
import { createLogger } from '../shared/logger';

const log = createLogger('spellcheck-extension');

// Compartment for dynamic enable/disable without recreating the editor
const spellCheckCompartment = new Compartment();

/**
 * Convert SpellCheckResult[] to CM6 Diagnostic[] with action buttons.
 */
function resultsToDiagnostics(results: SpellCheckResult[], view: EditorView): Diagnostic[] {
  const docLength = view.state.doc.length;

  return results
    .filter(r => r.from >= 0 && r.to <= docLength && r.from < r.to)
    .map(result => {
      const actions: Action[] = [];

      if (result.type === 'spelling') {
        // Add suggestion buttons (up to 5)
        for (const suggestion of result.suggestions) {
          actions.push({
            name: suggestion,
            apply(view: EditorView, from: number, to: number) {
              view.dispatch({ changes: { from, to, insert: suggestion } });
            }
          });
        }

        // "Add to dictionary" button
        actions.push({
          name: '+ Dictionary',
          apply(view: EditorView, _from: number, _to: number) {
            addToCustomDictionary(result.word).then(() => {
              forceLinting(view);
            });
          }
        });
      } else {
        // Grammar: single replacement button
        if (result.suggestions.length > 0) {
          const fix = result.suggestions[0];
          actions.push({
            name: fix,
            apply(view: EditorView, from: number, to: number) {
              view.dispatch({ changes: { from, to, insert: fix } });
            }
          });
        }
      }

      return {
        from: result.from,
        to: result.to,
        severity: result.type === 'spelling' ? 'error' as const : 'warning' as const,
        message: result.message,
        actions
      };
    });
}

/**
 * CM6 linter source — runs the spell/grammar engine on each lint pass.
 */
const spellCheckLinter = linter(
  async (view: EditorView): Promise<Diagnostic[]> => {
    const text = view.state.doc.toString();
    if (!text.trim()) return [];

    try {
      const results = await checkText(text);
      return resultsToDiagnostics(results, view);
    } catch (error) {
      log.error('Lint error:', error);
      return [];
    }
  },
  { delay: 500 }
);

/**
 * Create the spell check CodeMirror extension (wrapped in a Compartment for toggle).
 */
export function createSpellCheckExtension(enabled: boolean): Extension {
  return spellCheckCompartment.of(enabled ? spellCheckLinter : []);
}

/**
 * Toggle spell check on/off immediately via Compartment reconfiguration.
 */
export function toggleSpellCheckExtension(view: EditorView, enabled: boolean): void {
  view.dispatch({
    effects: spellCheckCompartment.reconfigure(enabled ? spellCheckLinter : [])
  });
}

/**
 * Destroy the spell checker and free resources.
 */
export function destroySpellChecker(): void {
  destroyEngine();
}

import { DataKeys } from '../../../../constants/constants';
import { getProperty } from '../../../../services/utils';
import type { SelectableObject } from '../../../../services/event.service';

/**
 * What an object is, as a word or two: "Protein", "Complex", "Pathway",
 * "Transition Reaction". Said by the phone's first screen and by the
 * Pathway Browser's sheet over it (spec 034, FR-014, FR-024).
 */
export function objectType(obj: SelectableObject): string {
  const className = getProperty(obj, DataKeys.CLASS_NAME) ?? obj.schemaClass;
  const category: string | undefined = getProperty(obj, DataKeys.CATEGORY);
  if (category) {
    const failed = obj.schemaClass === 'FailedReaction' ? 'Failed ' : '';
    return `${failed}${titleCase(category)} ${className}`;
  }
  return className === 'TopLevelPathway' ? 'Pathway' : className;
}

/** The names of the compartments an object is in, as the graph lists them. */
export function compartmentNames(obj: SelectableObject): string[] {
  return (getProperty(obj, DataKeys.COMPARTMENT) ?? []).map((has) => has.element.displayName);
}

function titleCase(text: string): string {
  return text.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

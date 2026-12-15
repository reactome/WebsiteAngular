/** One model as AlphaFold's summary for a UniProt accession lists it. */
export interface ListedModel {
  model_identifier: string;
  model_url: string;
}

/**
 * The AlphaFold model the viewer shows for a protein: the accession's own,
 * `AF-<accession>-F1`, wherever the summary lists it.
 *
 * The viewer took the summary's first model, and named it `AF-<accession>-F1`
 * whatever it was. The summary has since come to list other models first for
 * some proteins (BCL2's own is the third of five), so the viewer drew another
 * model under the protein's name. A summary without the accession's own
 * model gives its first, under that model's own name.
 */
export function alphaFoldModel(
  models: readonly ({ summary?: ListedModel | undefined } | undefined)[] | undefined,
  accession: string
): { id: string; url: string } | undefined {
  const listed = (models ?? []).flatMap((model) => (model?.summary ? [model.summary] : []));
  const own = `AF-${accession}-F1`;
  const model = listed.find((one) => one.model_identifier === own) ?? listed[0];
  if (!model?.model_url) return undefined;
  return { id: model.model_identifier || own, url: model.model_url };
}

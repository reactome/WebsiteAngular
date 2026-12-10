// The call table's scan follows a URL declared bare and set after (scan.spec.ts).
declare const CONTENT_SERVICE: string;
declare const http: { post<T>(url: string, body: unknown): T };

export class AssignedService {
  private readonly prefix = `${CONTENT_SERVICE}/interactors/`;
  details(psicquic: boolean) {
    let url: string;
    if (psicquic) url = `${this.prefix}psicquic/molecules/details`;
    else url = `${this.prefix}static/molecules/details`;
    return http.post<number[]>(url, 'TP53');
  }
}

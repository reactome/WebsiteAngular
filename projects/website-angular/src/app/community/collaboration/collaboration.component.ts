import { PageHeaderComponent } from '../../reactome-components/page-header/page-header.component';
import { ChangeDetectorRef, Component, OnInit, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { PageLayoutComponent } from '../../page-layout/page-layout.component';
import { StateMessageComponent } from '../../shared/state-message/state-message.component';
import { classifyThirdPartyFailure, type FailureClass } from '../../../utils/failure';

interface PathwayEntry {
  number: number;
  pathway: string;
  curator: string;
  topic: string;
  contact: string;
  docUrl: string;
  pdfUrl: string;
  pathwayUrl: string;
  docName: string;
}

//TODO: should go in a config file
const HTML_URL =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vRorn50RGvdhBflvIAMwr7zgsj3GQrsgBBOuzM6MaKN5ntPcTYRQiCNk5OcYt0aumeLjcUTbhDb_omc/pubhtml/sheet?headers=false&gid=1133159892';

@Component({
  selector: 'app-collaboration',
  imports: [PageHeaderComponent, PageLayoutComponent, RouterLink, StateMessageComponent],
  templateUrl: './collaboration.component.html',
  styleUrl: './collaboration.component.scss',
})
export class CollaborationComponent implements OnInit {
  private http = inject(HttpClient);
  // Plain fields assigned from an async callback: the app is zoneless, so
  // nothing notices them changing without being told.
  private cdr = inject(ChangeDetectorRef);

  entries: PathwayEntry[] = [];
  loading = true;
  /** Why the list could not be read; the sheet is a third party's. */
  failure: FailureClass | undefined;

  ngOnInit() {
    this.load();
  }

  /** Reads the list, again when the reader presses Try again. */
  load() {
    this.loading = true;
    this.failure = undefined;
    this.http.get(HTML_URL, { responseType: 'text' }).subscribe({
      next: (html) => {
        this.entries = this.parseHtml(html);
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: (error: unknown) => {
        this.failure = classifyThirdPartyFailure(error);
        this.loading = false;
        this.cdr.markForCheck();
      },
    });
  }

  get topics(): string[] {
    const set = new Set(this.entries.map((e) => e.topic));
    return Array.from(set).sort();
  }

  entriesForTopic(topic: string): PathwayEntry[] {
    return this.entries.filter((e) => e.topic === topic);
  }

  //TODO: export to util
  private parseHtml(html: string): PathwayEntry[] {
    const entries: PathwayEntry[] = [];
    const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/g;
    const cellRegex = /<td[^>]*>([\s\S]*?)<\/td>/g;
    const linkRegex = /href="https:\/\/www\.google\.com\/url\?q=([^&]+)&/g;
    const tagRegex = /<[^>]+>/g;

    let rowMatch;
    while ((rowMatch = rowRegex.exec(html)) !== null) {
      const rowHtml = rowMatch[1] ?? '';
      const cells: { text: string; links: string[] }[] = [];

      let cellMatch;
      const cellRe = new RegExp(cellRegex.source, 'g');
      while ((cellMatch = cellRe.exec(rowHtml)) !== null) {
        const cellHtml = cellMatch[1] ?? '';
        const text = cellHtml
          .replace(tagRegex, '')
          .replace(/&amp;/g, '&')
          .replace(/&#39;/g, "'")
          .replace(/&quot;/g, '"')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .trim();
        const links: string[] = [];
        let linkMatch;
        const linkRe = new RegExp(linkRegex.source, 'g');
        while ((linkMatch = linkRe.exec(cellHtml)) !== null) {
          links.push(decodeURIComponent((linkMatch[1] ?? '').replace(/&amp;/g, '&')));
        }
        cells.push({ text, links });
      }

      // Number, Word doc, PDF, pathway, curator, topic, and an optional contact.
      const [numberCell, docCell, pdfCell, pathwayCell, curatorCell, topicCell, contactCell] =
        cells;
      if (!numberCell || !docCell || !pdfCell || !pathwayCell || !curatorCell || !topicCell) {
        continue;
      }

      // Skip header row and empty rows
      const num = parseInt(numberCell.text, 10);
      if (isNaN(num)) continue;

      const pathway = pathwayCell.text;
      if (!pathway) continue;

      const docUrl = docCell.links[0] || '';
      const pdfUrl = pdfCell.links[0] || '';
      const pathwayUrl = pathwayCell.links[0] || '';

      // Extract document name from whichever cell has a filename
      const rawDocName = docCell.text || pdfCell.text || '';
      const docName = this.cleanFilename(rawDocName);

      entries.push({
        number: num,
        pathway,
        curator: curatorCell.text,
        topic: topicCell.text,
        contact: contactCell?.text || 'help@reactome.org',
        docUrl,
        pdfUrl,
        pathwayUrl,
        docName,
      });
    }

    return entries.sort((a, b) => a.pathway.localeCompare(b.pathway));
  }

  private cleanFilename(raw: string): string {
    return raw
      .replace(/\.(docx?|pdf|xlsx?)$/i, '') // remove extension
      .replace(/^Reactome_/i, '') // remove Reactome prefix
      .replace(/_/g, ' ') // underscores to spaces
      .replace(/([a-z])([A-Z])/g, '$1 $2') // split CamelCase
      .trim();
  }
}

import {
  Component,
  computed,
  effect,
  input,
  linkedSignal,
  signal,
  Signal,
  viewChild,
} from '@angular/core';
import type { MoleculeGroup } from '../molecule-tab.component';
import { MatTable, MatTableDataSource, MatTableModule } from '@angular/material/table';
import { MatCheckbox } from '@angular/material/checkbox';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { MatSort, MatSortHeader } from '@angular/material/sort';
import { MatIcon } from '@angular/material/icon';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { ScrollingModule } from '@angular/cdk/scrolling';

type MoleculeRow = {
  [key: string]: string;
  type: string;
  identifier: string;
  name: string;
};

@Component({
  selector: 'cr-molecule-download-table',
  imports: [
    MatCheckbox,
    MatSort,
    MatSortHeader,
    MatIcon,
    MatButton,
    ReactiveFormsModule,
    FormsModule,
    MatIconButton,
    MatMenuTrigger,
    MatMenu,
    MatMenuItem,
    MatTooltip,
    ScrollingModule,
    MatTableModule,
  ],
  templateUrl: './molecule-download-table.component.html',
  styleUrl: './molecule-download-table.component.scss',
})
export class MoleculeDownloadTableComponent {
  readonly moleculeData = input.required<MoleculeGroup[]>();
  readonly sort = viewChild.required(MatSort);
  readonly objId = input.required<string | undefined>();

  readonly table = viewChild.required(MatTable);

  readonly tableData = computed(() => {
    return this.moleculeData().flatMap((group) =>
      group.data.map((data) => {
        const entity = data.entity;
        return {
          type: entity.type,
          identifier: entity.identifier,
          name: entity.formattedName,
        };
      })
    );
  });

  readonly category = computed(() => this.moleculeData().map((data) => data.category));

  readonly selectedCategory = linkedSignal(() => this.category());

  readonly includeType = signal(true);
  readonly includeIdentifier = signal(true);
  readonly includeName = signal(true);

  readonly displayedColumns: Signal<string[]> = computed(() => ['type', 'identifier', 'name']);

  readonly exportedColumns: Signal<string[]> = computed(() => {
    const fields = [];
    if (this.includeType()) fields.push('type');
    if (this.includeIdentifier()) fields.push('identifier');
    if (this.includeName()) fields.push('name');
    return fields;
  });

  readonly filteredData = computed<MoleculeRow[]>(() => {
    return this.tableData().filter((molecule) => this.selectedCategory().includes(molecule.type));
  });

  readonly finalData = this.filteredData;

  readonly maxWidths = computed(() => {
    const columns = this.displayedColumns();
    const maxData = new Map<string, string>(columns.map((column) => [column, '']));
    this.filteredData().forEach((row) => {
      columns.forEach((column) => {
        const value = row[column] ?? '';
        if ((maxData.get(column) ?? '').length < value.length) maxData.set(column, value);
      });
    });
    return maxData;
  });

  /**
   * A plain data source: the CDK table scrolls virtually by itself inside a
   * virtual scroll viewport. ng-table-virtual-scroll's data source, kept from
   * before the table could, cut the rows to the range in view too, so the
   * table cut an already cut list: fewer rows with every scroll, then none
   * (#1432).
   */
  dataSource = new MatTableDataSource<MoleculeRow>([]);

  constructor() {
    effect(() => {
      this.dataSource.data = this.finalData();
      this.table().renderRows();
    });

    effect(() => {
      this.dataSource.sort = this.sort();
      this.table().renderRows();
    });
  }

  getExportData() {
    return this.tableData()
      .filter((molecule) => this.selectedCategory().includes(molecule.type))
      .map((row) => {
        const newRow = {} as MoleculeRow;
        if (this.includeType()) newRow.type = row.type;
        if (this.includeIdentifier()) newRow.identifier = row.identifier;
        if (this.includeName()) newRow.name = row.name;
        return newRow;
      })
      .filter((row) => Object.keys(row).length > 0);
  }

  exportToTSV(): void {
    if (this.tableData().length === 0) return;

    const exportData = this.getExportData();

    const keys = this.exportedColumns();
    const tsvRows = [
      keys.join('\t'),
      ...exportData.map((row: MoleculeRow) => keys.map((key) => row[key]).join('\t')),
    ];

    const tsvContent = tsvRows.join('\n');
    const blob = new Blob([tsvContent], { type: 'text/tab-separated-values' });

    const a = document.createElement('a');
    a.href = window.URL.createObjectURL(blob);
    a.download = `Participating Molecules [${this.objId()}].tsv`;
    a.click();
    a.remove();
  }

  onCategoryToggle(category: string) {
    const currentValue = this.selectedCategory();
    if (!currentValue.includes(category)) {
      this.selectedCategory.set([...currentValue, category]);
    } else {
      this.selectedCategory.set(currentValue.filter((c) => c !== category));
    }
  }
}

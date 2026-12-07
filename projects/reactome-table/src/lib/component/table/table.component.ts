import {
  afterRenderEffect,
  AfterViewInit,
  Component,
  computed,
  ElementRef,
  input,
  linkedSignal,
  OnChanges,
  OnDestroy,
  OnInit,
  signal,
  Signal,
  SimpleChanges,
  TrackByFunction,
  viewChild,
  inject,
  untracked,
} from '@angular/core';
import { Settings } from '../../model/table.model';
import { Clipboard } from '@angular/cdk/clipboard';
import { Cell, Coords, TableStore } from '../../state/table.store';
import * as Ranges from '../../state/ranges';
import {
  combineLatest,
  combineLatestWith,
  delay,
  distinctUntilChanged,
  filter,
  first,
  firstValueFrom,
  map,
  Observable,
  share,
  skip,
  tap,
} from 'rxjs';
import { isDefined } from '../../model/utils.model';
import { parseClipboardText } from '../../utils/table.util';
import { UntilDestroy, untilDestroyed } from '@ngneat/until-destroy';
import { settingsInput, tableInput } from '../../utils/web-component-utils';
import { outputFromObservable, toSignal } from '@angular/core/rxjs-interop';
import {
  CdkVirtualScrollViewport,
  CdkFixedSizeVirtualScroll,
  CdkVirtualForOf,
} from '@angular/cdk/scrolling';
import { downloadTable, DownloadTableComponent } from '../download-table/download-table.component';
import { LetDirective } from '@ngrx/component';
import { FormsModule } from '@angular/forms';
import { MatIconButton, MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { UploadTableComponent } from '../upload-table/upload-table.component';
import { AsyncPipe } from '@angular/common';
@UntilDestroy()
@Component({
  selector: 'reactome-table',
  templateUrl: './table.component.html',
  styleUrls: ['./table.component.scss'],
  providers: [TableStore],
  imports: [
    LetDirective,
    CdkVirtualScrollViewport,
    CdkFixedSizeVirtualScroll,
    FormsModule,
    MatIconButton,
    MatIcon,
    MatButton,
    CdkVirtualForOf,
    UploadTableComponent,
    DownloadTableComponent,
    AsyncPipe,
  ],
})
export class TableComponent implements OnInit, OnChanges, AfterViewInit, OnDestroy {
  private clipboard = inject(Clipboard);
  readonly tableStore = inject(TableStore);

  // Optional: the input is rendered only once there are start coordinates, and
  // focusInput() can run before it is -- a required query threw NG0951 there.
  readonly input = viewChild<ElementRef<HTMLInputElement>>('flyingRename');
  readonly rootRef = viewChild.required<ElementRef<HTMLDivElement>>('root');
  readonly cornerRef = viewChild<ElementRef<HTMLTableCellElement>>('corner');
  readonly viewport = viewChild.required<CdkVirtualScrollViewport>('scrollViewport');
  isDraggingMouse: boolean = false;
  isDraggingFile: boolean = false;

  readonly userSettings = input<Partial<Settings>, Partial<Settings> | string>(
    {},
    {
      transform: settingsInput,
    }
  );
  readonly name = input<string>('default-name');
  readonly table = input<string[][] | undefined, string[][] | string | undefined>(undefined, {
    transform: tableInput,
  });

  readonly numberOfColumns = input<number | undefined>(undefined);
  readonly numberOfRows = input<number | undefined>(undefined);

  // Virtual Viewport management
  readonly minColWidth = input<number>(12);
  readonly rowHeight = input<number>(25);
  readonly maxHeight = input<number | undefined>(undefined);

  readonly minBufferRows = input<number>(50);
  readonly maxBufferRows = input<number>(100);

  readonly minBufferPx = computed(() => this.minBufferRows() * this.rowHeight());
  readonly maxBufferPx = computed(() => this.maxBufferRows() * this.rowHeight());

  readonly height = computed(() => {
    let height =
      (this.data().length + (this.settings()?.addRow ? 1 : 0)) * this.rowHeight() +
      this.scrollDimensions().bottom;
    const maxHeight = this.maxHeight();
    if (maxHeight) height = height < maxHeight ? height : maxHeight;
    return height;
  });
  readonly scrollOffset = signal(0);

  // Styling logic reactive to resize
  readonly scrollDimensions = linkedSignal(() => this.getScrollDimensions());
  scrollDimensionsObserver = new ResizeObserver(() =>
    this.scrollDimensions.set(this.getScrollDimensions())
  );

  getScrollDimensions() {
    const scrollPanel = this.viewport().elementRef.nativeElement;
    return {
      bottom: scrollPanel.offsetHeight - scrollPanel.clientHeight,
      right: scrollPanel.offsetWidth - scrollPanel.clientWidth,
    };
  }

  readonly cornerRect = linkedSignal(() => this.cornerRef()?.nativeElement.getBoundingClientRect());
  cornerObserver = new ResizeObserver(() =>
    this.cornerRect.set(this.cornerRef()?.nativeElement.getBoundingClientRect())
  );

  readonly stickyOffset = linkedSignal(() => {
    const cornerRect = this.cornerRect();
    return {
      top: cornerRect?.height || 0,
      left: cornerRect?.width || 0,
      ...this.scrollDimensions(),
    };
  });

  readonly edgeVisibility = signal({ top: true, bottom: true, left: true, right: true });

  // Core logic
  readonly data: Signal<Cell[][]>;
  readonly settings: Signal<Settings | undefined>;
  data$: Observable<Cell[][]> = this.tableStore.data$;
  hasData$: Observable<boolean> = this.tableStore.hasData$;
  /** How many rows of data the table holds, the column names' row left out. */
  dataRowCount$: Observable<number> = this.tableStore.dataRowCount$;
  cleanData$: Observable<string[][]> = this.tableStore.cleanData$;
  start$: Observable<Coords> = this.tableStore.start$;
  stop$: Observable<Coords> = this.tableStore.stop$;
  startCell$: Observable<HTMLTableCellElement | null> = this.start$.pipe(
    distinctUntilChanged(Ranges.equals),
    delay(0), // Allow resizing of cell before updating size of input
    tap((start) => {
      if (
        start.y < this.viewport().getRenderedRange().start ||
        start.y > this.viewport().getRenderedRange().end
      ) {
        this.viewport().scrollToIndex(start.y, 'instant');
      }
    }),
    delay(0), // Make sure cell is rendered after having been scrolled to
    map((start) => this.getHTMLCellElement(start.x, start.y)),
    tap((cell) => {
      // Not drawn: a virtual scroll renders only the rows near the viewport.
      if (!cell) return;
      cell.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      if (isHiddenBehindSticky(cell, this.viewport().elementRef.nativeElement, this.rowHeight()))
        scrollToElementManually(cell, this.viewport().elementRef.nativeElement, this.rowHeight());
    }),
    share()
  );
  startClasses$: Observable<Record<string | number, boolean>> = combineLatest(
    [this.startCell$, this.tableStore.hasFocus$],
    (start, hasFocus) =>
      Array.from(start?.classList || []).reduce((o, clazz) => ({ ...o, [clazz]: true }), {
        visible: hasFocus,
      } as Record<string | number, boolean>)
  );
  inputLevel$: Observable<number> = this.start$.pipe(
    map((start) => (start.x === 0 ? 6 : start.y === 0 ? 4 : 2))
  );
  inputValue$: Observable<string> = this.tableStore.value$;
  maxColumns$ = this.tableStore.maxColumns$;

  startCoords$: Observable<DOMRect> = this.startCell$.pipe(
    filter(isDefined),
    combineLatestWith(this.inputValue$), // Resize input upon value change
    distinctUntilChanged(),
    delay(0),
    map(([cell]) => {
      const cellRect = cell.getBoundingClientRect();
      const tableCoords = this.viewport().elementRef.nativeElement.getBoundingClientRect();
      cellRect.x += this.viewport().measureScrollOffset('left') - tableCoords.x;
      cellRect.y += this.viewport().measureScrollOffset('top') - tableCoords.y;
      const style = window.getComputedStyle(cell);
      cellRect.width -=
        parseFloat(style.getPropertyValue('padding-left')) +
        parseFloat(style.getPropertyValue('padding-right'));
      cellRect.height -=
        parseFloat(style.getPropertyValue('padding-top')) +
        parseFloat(style.getPropertyValue('padding-bottom'));
      return cellRect;
    })
  );

  settings$: Observable<Settings> = this.tableStore.settings$;
  value!: string;

  readonly tableChange = outputFromObservable<string[][]>(this.cleanData$.pipe(skip(1)));

  constructor() {
    this.data = toSignal(this.tableStore.data$, {
      initialValue: [
        [
          {
            value: '',
            selected: false,
            visibility: 'visible',
          },
        ],
      ],
    });
    this.settings = toSignal(this.tableStore.settings$);
    // The virtual scroll measures its viewport only when made and when the
    // window is resized. A height changed by an input (maxHeight, a phone's
    // "N more rows") is measured again here, or the rows past the old height's
    // buffer were never drawn.
    afterRenderEffect(() => {
      this.height();
      untracked(() => this.viewport().checkViewportSize());
    });
  }

  // Cleared on destroy: the viewport query is required and the table sits
  // inside *ngrxLet, so a callback that lands after the table has gone would
  // throw NG0951.
  private afterViewInitTimer?: ReturnType<typeof setTimeout>;

  ngAfterViewInit(): void {
    this.afterViewInitTimer = setTimeout(() => {
      this.updateEdgeVisibility();
      this.scrollDimensionsObserver.observe(this.viewport().elementRef.nativeElement);
      const corner = this.cornerRef();
      if (corner) this.cornerObserver.observe(corner.nativeElement);
    });
  }

  ngOnInit(): void {
    //Initialize settings
    this.tableStore.settings({ settings: this.userSettings() });

    // Focus input after position and size updated
    this.startCoords$.pipe(delay(1), untilDestroyed(this)).subscribe(() => this.focusInput());

    this.inputValue$.pipe(untilDestroyed(this)).subscribe((value) => (this.value = value));

    this.tableStore.init({
      table: this.table(),
      numberOfRows: this.numberOfRows(),
      numberOfColumns: this.numberOfColumns(),
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['userSettings'] && !changes['userSettings'].firstChange)
      this.tableStore.settings({ settings: this.userSettings() });
  }

  ngOnDestroy(): void {
    clearTimeout(this.afterViewInitTimer);
    this.cornerObserver.disconnect();
    this.scrollDimensionsObserver.disconnect();
  }

  mousedown($event: MouseEvent) {
    this.isDraggingMouse = true;
    const { x, y } = this.getCell($event);
    this.tableStore.write({ value: this.value });
    this.selectCell(x, y, $event.shiftKey);
    $event.preventDefault();
  }

  focusInput() {
    const input = this.input()?.nativeElement;
    input?.focus();
  }

  selectCell(x: number, y: number, shift: boolean = false) {
    if (isNaN(x) || isNaN(y)) return;
    this.tableStore.selectCell({ coords: { x, y }, shift: shift });
    this.focusInput();
  }

  private previousStop?: Coords;

  mousemove($event: MouseEvent) {
    if (this.isDraggingMouse) {
      const stop = this.getCell($event);
      if (this.previousStop?.x !== stop.x || this.previousStop.y !== stop.y)
        this.tableStore.selectRange({ stop });
      this.previousStop = stop;
    }
  }

  mouseup() {
    this.isDraggingMouse = false;
  }

  deselect() {
    this.tableStore.deselect();
  }

  addColumn() {
    this.tableStore.addColumn();
  }

  addRow() {
    this.tableStore.addRow();
  }

  deleteColumn(x: number) {
    this.tableStore.deleteColumn({ x });
  }

  deleteRow(y: number) {
    this.tableStore.deleteRow({ y });
  }

  focusLastCell(_$event: Event) {
    this.tableStore.focusLast();
  }

  keydown($event: KeyboardEvent, input?: HTMLInputElement): void {
    setTimeout(() => {
      const shift = $event.shiftKey;

      this.tableStore.write({ value: input?.value || this.value });

      const keyToAction: Map<string, () => void> = new Map([
        ['ArrowRight', () => this.tableStore.right({ shift })],
        ['ArrowLeft', () => this.tableStore.left({ shift })],
        ['ArrowUp', () => this.tableStore.up({ shift })],
        ['ArrowDown', () => this.tableStore.down({ shift })],
        ['Delete', () => this.tableStore.delete()],
        ['Enter', () => this.tableStore.down({ shift: false })],
        [
          'Tab',
          () =>
            shift
              ? this.tableStore.left({ shift: false })
              : this.tableStore.right({ shift: false }),
        ],
      ]);
      const action = keyToAction.get($event.key);
      if (action) {
        action.call(this);
        $event.preventDefault();
      }
    });
  }

  pasteValues($event: ClipboardEvent) {
    $event.preventDefault();
    const text = $event.clipboardData?.getData('text');
    if (text !== undefined) this.tableStore.paste({ table: parseClipboardText(text) });
  }

  /**
   * Pastes text read from outside the table, as a Paste button does (spec 034,
   * T032): at the selection, or at the first cell of data when nothing is
   * selected. Rows and cells as a paste into the table splits them.
   */
  pasteText(text: string): void {
    this.tableStore.pasteIntoData({ table: parseClipboardText(text) });
  }

  /**
   * Selects the first cell of data unless a cell is selected, and focuses the
   * table's input: where a paste from the system's own menu lands.
   */
  focusForPaste(): void {
    this.tableStore.start$.pipe(first()).subscribe((start) => {
      if (start.x === 0 && start.y === 0) this.selectCell(1, 1);
      else this.focusInput();
    });
  }

  copyValues() {
    this.tableStore.range$
      .pipe(first())
      .subscribe((range) => this.clipboard.copy(range.map((row) => row.join('\t')).join('\n')));
  }

  /** The cell's element, or null when the virtual scroll has not drawn it. */
  getHTMLCellElement(x: number, y: number): HTMLTableCellElement | null {
    return this.rootRef().nativeElement.querySelector<HTMLTableCellElement>(`[x='${x}'][y='${y}']`);
  }

  getCell($event: MouseEvent): Coords {
    const x = parseInt(($event.target as HTMLTableCellElement).getAttribute('x') as string);
    const y = parseInt(($event.target as HTMLTableCellElement).getAttribute('y') as string);
    return { x, y };
  }

  clear(): void {
    this.tableStore.clear();
  }

  importFile(file: File, replace = true): void {
    this.tableStore.importFile({ file, replace });
  }

  importFileContent(fileContent: { content: string; type: 'csv' | 'tsv' }, replace = true): void {
    this.tableStore.importFileContent({ ...fileContent, replace });
  }

  exportFile(): void {
    this.tableStore.cleanData$
      .pipe(first())
      .subscribe((table) => downloadTable(table, this.name()));
  }

  async getCurrentData(): Promise<string[][]> {
    return firstValueFrom(this.tableStore.cleanData$);
  }

  adjustPlaceholder() {
    this.scrollOffset.set(this.viewport().getRenderedRange().start * this.rowHeight());
  }

  trackByIndex: TrackByFunction<Cell[]> = (index: number) => {
    return index;
  };

  async onDropFile($event: DragEvent) {
    $event.preventDefault();
    this.isDraggingFile = false;
    if (!$event.dataTransfer) return;

    const settings = await firstValueFrom(this.settings$);

    // The first dropped item that is a file; anything else is ignored.
    const firstFile = Array.from($event.dataTransfer.items)
      .find((item) => item.kind === 'file')
      ?.getAsFile();

    if (firstFile) this.importFile(firstFile, settings.dropReplace);
  }

  dragCounter = 0;

  onDragEnter($event: DragEvent) {
    this.dragCounter++;
    if ($event.dataTransfer?.files) this.isDraggingFile = true;
  }

  onDragLeave() {
    this.dragCounter--;
    if (this.dragCounter === 0) {
      this.isDraggingFile = false;
    }
  }

  updateEdgeVisibility() {
    const viewport = this.viewport();
    this.edgeVisibility.set({
      top: viewport.measureScrollOffset('top') < 2,
      bottom: viewport.measureScrollOffset('bottom') < 2,
      right: viewport.measureScrollOffset('right') < 2,
      left: viewport.measureScrollOffset('left') < 2,
    });
  }
}

function isHiddenBehindSticky(el: HTMLElement, container: HTMLElement, stickyHeight = 60): boolean {
  const containerTop = container.getBoundingClientRect().top;
  const elementTop = el.getBoundingClientRect().top;
  const offset = elementTop - containerTop;
  return offset <= stickyHeight;
}

function scrollToElementManually(el: HTMLElement, container: HTMLElement, stickyHeight = 60) {
  const containerTop = container.getBoundingClientRect().top;
  const elementTop = el.getBoundingClientRect().top;
  const offset = elementTop - containerTop;
  container.scrollTo({
    top: container.scrollTop + offset - stickyHeight,
    behavior: 'instant',
  });
}

import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { Dropdown, DropdownOption, Segmented, Toaster } from '@iotility/shared-ui';
import { TsIcon, segmentIcon } from '../icon';
import { TsPhoto } from '../photo/ts-photo';
import { PortfolioActionEvent, PortfolioCard, PortfolioColumn, PortfolioFigure, PortfolioSort } from './portfolio.model';

type View = 'sheets' | 'table';

const VIEW_OPTIONS = [
  { id: 'sheets', label: 'Sheets', ...segmentIcon('grid') },
  { id: 'table', label: 'Table', ...segmentIcon('list') },
];
/** Uploaded pictures are read into memory; larger files are refused rather than stalling the page. */
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

/**
 * A vertical's portfolio, shared by Buildings and Indoor Assets: the figures across every site, then each
 * site as a sheet (picture beside its facts) or as a table row, with search, sort and the view in the URL.
 * Data in, actions out: the page builds the cards and decides what each action opens.
 */
@Component({
  selector: 'ts-portfolio',
  imports: [Dropdown, Segmented, TsIcon, TsPhoto],
  templateUrl: './portfolio.html',
  styleUrl: './portfolio.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TsPortfolio {
  /** The vertical's name in the breadcrumb and the list heading, e.g. "Buildings". */
  readonly vertical = input.required<string>();
  /** Singular noun for search text and the table's first column, e.g. "building". */
  readonly noun = input.required<string>();
  readonly lede = input('');
  readonly figures = input<readonly PortfolioFigure[]>([]);
  readonly cards = input.required<readonly PortfolioCard[]>();
  readonly sorts = input.required<readonly PortfolioSort[]>();
  readonly columns = input<readonly PortfolioColumn[]>([]);
  /** Label of the add button; none when the vertical can't add a site here. */
  readonly addLabel = input<string | null>(null);

  readonly action = output<PortfolioActionEvent>();
  readonly add = output<void>();

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(Toaster);
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly viewOptions = VIEW_OPTIONS;
  protected readonly search = signal('');
  protected readonly view = signal<View>('sheets');
  protected readonly sortId = signal('');
  /** Uploaded card pictures, keyed by card id; kept in memory for the session. */
  protected readonly photos = signal<Readonly<Partial<Record<string, string>>>>({});

  protected readonly sortOptions = computed<DropdownOption[]>(() => this.sorts().map(({ id, label, description }) => ({ id, label, description })));
  protected readonly sort = computed(() => this.sorts().find((sort) => sort.id === this.sortId()) ?? this.sorts()[0]);
  protected readonly shown = computed(() => {
    const search = this.search().trim().toLowerCase();
    const sort = this.sort();
    const cards = this.cards().filter((card) => !search || `${card.name} ${card.search}`.toLowerCase().includes(search));
    const sign = sort.direction === 'asc' ? 1 : -1;
    return cards.slice().sort((a, b) => {
      const left = a.sort[sort.id] ?? '';
      const right = b.sort[sort.id] ?? '';
      const order = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right));
      return sign * order || a.name.localeCompare(b.name);
    });
  });

  constructor() {
    effect(() => {
      const params = this.query();
      untracked(() => {
        this.view.set(params.get('view') === 'table' ? 'table' : 'sheets');
        const sort = params.get('sort');
        this.sortId.set(sort && this.sorts().some((option) => option.id === sort) ? sort : '');
      });
    });
  }

  protected setView(view: string): void {
    this.view.set(view === 'table' ? 'table' : 'sheets');
    this.syncUrl();
  }

  protected setSort(option: DropdownOption): void {
    this.sortId.set(option.id);
    this.syncUrl();
  }

  protected searchFor(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value);
  }

  protected run(card: PortfolioCard, action: string): void {
    this.action.emit({ card, action });
  }

  /** Opening a card (its name, a table row) does what its first action does. */
  protected open(card: PortfolioCard): void {
    const first = card.actions[0];
    if (first) this.run(card, first.id);
  }

  protected goHome(): void {
    void this.router.navigateByUrl(this.router.url.startsWith('/twinscape') ? '/twinscape/home' : '/home');
  }

  protected onPhotoUpload(id: string, file: File): void {
    if (!file.type.startsWith('image/') || file.size > MAX_PHOTO_BYTES) {
      this.toast.danger('Picture not added', 'Use a PNG or JPG under 8 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string') this.photos.update((photos) => ({ ...photos, [id]: result }));
    };
    reader.onerror = () => this.toast.danger('Picture not added', 'The file could not be read.');
    reader.readAsDataURL(file);
  }

  protected clearPhoto(id: string): void {
    this.photos.update((photos) => {
      const next = { ...photos };
      delete next[id];
      return next;
    });
  }

  private syncUrl(): void {
    const first = this.sorts()[0]?.id;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { view: this.view() === 'sheets' ? null : this.view(), sort: !this.sortId() || this.sortId() === first ? null : this.sortId() },
      replaceUrl: true,
    });
  }
}

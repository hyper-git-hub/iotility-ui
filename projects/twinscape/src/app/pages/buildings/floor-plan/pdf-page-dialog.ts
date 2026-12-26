import { ChangeDetectionStrategy, Component, effect, input, output, signal, untracked } from '@angular/core';
import { Modal } from '@iotility/shared-ui';
import { PlanPdf } from '../workspace/plan-pdf';

/** Asks which page of a PDF is the plan of the open floor. */
@Component({
  selector: 'app-pdf-page-dialog',
  imports: [Modal],
  template: `
    <ui-modal [open]="!!pdf()" labelledBy="pdf-page-title" (closed)="closed.emit()">
      <div modal-header>
        <p class="ui-eyebrow">{{ floor() }}</p>
        <h2 id="pdf-page-title" class="title">Which page is this floor?</h2>
      </div>

      <div class="body">
        <ul class="pages">
          @for (page of pages(); track page.number) {
            <li>
              <button type="button" [attr.aria-label]="'Use page ' + page.number" (click)="picked.emit(page.number)">
                <span class="sheet">@if (page.src) { <img [src]="page.src" alt="" /> }</span>
                Page {{ page.number }}
              </button>
            </li>
          }
        </ul>
      </div>

      <div modal-footer class="flex w-full justify-end">
        <button type="button" class="ui-btn ui-btn-secondary" (click)="closed.emit()">Cancel</button>
      </div>
    </ui-modal>
  `,
  styleUrl: './plan-dialogs.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PdfPageDialog {
  readonly pdf = input<PlanPdf | null>(null);
  readonly floor = input('');
  readonly closed = output<void>();
  readonly picked = output<number>();

  protected readonly pages = signal<readonly { readonly number: number; readonly src: string }[]>([]);

  constructor() {
    effect((onCleanup) => {
      const pdf = this.pdf();
      let stopped = false;
      onCleanup(() => (stopped = true));
      untracked(() => {
        this.pages.set(Array.from({ length: pdf?.pages ?? 0 }, (_, index) => ({ number: index + 1, src: '' })));
        if (pdf) void this.draw(pdf, () => stopped);
      });
    });
  }

  /** One page at a time, so a long PDF shows its first pages soon. */
  private async draw(pdf: PlanPdf, stopped: () => boolean): Promise<void> {
    for (let number = 1; number <= pdf.pages && !stopped(); number++) {
      // A page that cannot be drawn, or a PDF closed meanwhile, leaves a blank sheet that still has its number.
      const src = await pdf.thumbnail(number).catch(() => '');
      if (!stopped()) this.pages.update((pages) => pages.map((page) => (page.number === number ? { number, src } : page)));
    }
  }
}

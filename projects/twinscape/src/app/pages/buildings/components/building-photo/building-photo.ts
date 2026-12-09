import { ChangeDetectionStrategy, Component, ElementRef, input, output, signal, viewChild } from '@angular/core';
import { TsIcon } from '../../../../shared/ui/icon';

/**
 * A building's picture on the portfolio card: the photo the operator uploaded, lifted off the
 * card with a slight perspective tilt, or the mock's gradient placeholder until one exists.
 * Display only — reading the file, storing it and the toast live in the page.
 */
@Component({
  selector: 'app-building-photo',
  imports: [TsIcon],
  templateUrl: './building-photo.html',
  styleUrl: './building-photo.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BuildingPhoto {
  readonly name = input.required<string>();
  readonly image = input<string | null>(null);
  readonly upload = output<File>();
  readonly remove = output<void>();

  /** Placeholder's faint floor bands, as the mock draws them behind "No image uploaded". */
  protected readonly bands = [0, 1, 2, 3, 4, 5, 6, 7];
  protected readonly dragging = signal(false);
  private readonly fileInput = viewChild.required<ElementRef<HTMLInputElement>>('file');

  protected pick(): void {
    this.fileInput().nativeElement.click();
  }

  protected onPick(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) this.upload.emit(file);
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(true);
  }

  protected onDragLeave(): void {
    this.dragging.set(false);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) this.upload.emit(file);
  }
}

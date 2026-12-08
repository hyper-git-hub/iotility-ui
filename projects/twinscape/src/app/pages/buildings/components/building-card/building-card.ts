import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { Building, BuildingVendor } from '../../buildings.data';

const VENDOR_TONES: Record<BuildingVendor['tone'], string> = {
  green: 'bg-green-50 text-green-600 dark:bg-green-900/20 dark:text-green-400',
  amber: 'bg-amber-50 text-amber-600 dark:bg-amber-900/20 dark:text-amber-400',
  gray: 'bg-gray-100 text-gray-400 dark:bg-gray-800',
};

/**
 * One portfolio building: image placeholder with badges, occupancy, the four headline
 * numbers, the offline notice, the ESG strip and the vendor chips. The whole card opens
 * the building; it reports intent only.
 */
@Component({
  selector: 'app-building-card',
  host: { class: 'block min-w-0' },
  imports: [DecimalPipe],
  templateUrl: './building-card.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BuildingCard {
  readonly building = input.required<Building>();
  readonly open = output<void>();

  protected readonly typeTagClass = computed(() =>
    this.building().type === 'mixed'
      ? 'bg-cyan-50 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-300'
      : 'bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
  );

  protected readonly esgScoreClass = computed(() =>
    this.building().esg.scoreTone === 'amber'
      ? 'text-amber-600 dark:text-amber-400'
      : 'text-emerald-600 dark:text-emerald-400',
  );

  protected vendorTone(tone: BuildingVendor['tone']): string {
    return VENDOR_TONES[tone];
  }

  /** Enter/Space on the focusable card, mirroring the click. */
  protected activate(event: Event): void {
    if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') return;
    if (event instanceof KeyboardEvent) event.preventDefault();
    this.open.emit();
  }
}

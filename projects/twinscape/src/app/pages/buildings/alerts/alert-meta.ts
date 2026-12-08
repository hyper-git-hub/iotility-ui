import { IconName } from '../../../shared/ui/icons';
import { AlertCategory } from '../workspace/sb.model';

export const CATEGORY_META: Record<AlertCategory, { label: string; icon: IconName }> = {
  fire: { label: 'Fire', icon: 'fire' },
  air: { label: 'Air quality', icon: 'wind' },
  leak: { label: 'Water leak', icon: 'drop' },
  utility: { label: 'Abnormal utility use', icon: 'bolt' },
  outage: { label: 'Device outage', icon: 'wifiOff' },
  occupancy: { label: 'Occupancy breach', icon: 'people' },
};

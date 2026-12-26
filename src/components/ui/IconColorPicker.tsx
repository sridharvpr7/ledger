import { CategoryIcon } from './CategoryIcon';

export interface IconOption {
  id: string;
  label: string;
}

export const SHARED_COLOR_OPTIONS: ReadonlyArray<string> = [
  '#6447DC',
  '#A791FF',
  '#44D9AA',
  '#5B9BFF',
  '#F4A261',
  '#FF7E91',
  '#EC4899',
];

export const GENERAL_ICON_OPTIONS: ReadonlyArray<IconOption> = [
  { id: 'tag', label: 'Tag' },
  { id: 'utensils', label: 'Food & dining' },
  { id: 'shopping-bag', label: 'Shopping' },
  { id: 'car', label: 'Transport' },
  { id: 'lightbulb', label: 'Utilities' },
  { id: 'film', label: 'Entertainment' },
  { id: 'shirt', label: 'Clothing' },
  { id: 'book-open', label: 'Education' },
  { id: 'dumbbell', label: 'Fitness' },
  { id: 'gift', label: 'Gifts' },
  { id: 'heart-pulse', label: 'Health' },
  { id: 'armchair', label: 'Home' },
  { id: 'plane', label: 'Travel' },
  { id: 'briefcase', label: 'Work' },
  { id: 'coins', label: 'Savings & coins' },
  { id: 'trending-up', label: 'Investments' },
  { id: 'rotate-ccw', label: 'Refunds' },
  { id: 'landmark', label: 'Bank' },
  { id: 'banknote', label: 'Cash' },
  { id: 'credit-card', label: 'Credit card' },
  { id: 'shield', label: 'Security' },
  { id: 'music', label: 'Media' },
  { id: 'cloud', label: 'Cloud' },
  { id: 'target', label: 'Goal' },
  { id: 'repeat', label: 'Recurring' },
  { id: 'graduation-cap', label: 'Tuition' },
  { id: 'wallet', label: 'Wallet' },
];

export function IconColorPreview({
  icon,
  color = '#A791FF',
  title,
  subtitle,
  rightText,
}: {
  icon: string;
  color?: string;
  title: string;
  subtitle?: string;
  rightText?: string;
}) {
  return (
    <div
      className="flex items-center justify-between gap-3 rounded-2xl p-3.5"
      style={{
        background: `linear-gradient(135deg, ${color}18 0%, var(--field) 75%)`,
        border: '1px solid var(--edge)',
      }}
    >
      <div className="flex items-center gap-3 min-w-0">
        <CategoryIcon icon={icon} color={color} boxSize={40} size={18} />
        <div className="min-w-0">
          <div className="text-[14.5px] font-semibold truncate">{title}</div>
          {subtitle && (
            <div className="text-[12px] truncate" style={{ color: 'var(--muted)' }}>
              {subtitle}
            </div>
          )}
        </div>
      </div>
      {rightText && (
        <div className="text-[15px] font-bold tabular-nums shrink-0">{rightText}</div>
      )}
    </div>
  );
}

export function IconColorPicker({
  icon,
  onChangeIcon,
  color = '#A791FF',
  onChangeColor,
  iconOptions = GENERAL_ICON_OPTIONS,
  colorOptions = SHARED_COLOR_OPTIONS,
  iconLabel = 'Icon',
  colorLabel = 'Color',
  disabled = false,
}: {
  icon: string;
  onChangeIcon: (icon: string) => void;
  color?: string;
  onChangeColor?: (color: string) => void;
  iconOptions?: ReadonlyArray<IconOption>;
  colorOptions?: ReadonlyArray<string>;
  iconLabel?: string;
  colorLabel?: string;
  disabled?: boolean;
}) {
  const palette = colorOptions.some((c) => c.toLowerCase() === color.toLowerCase())
    ? colorOptions
    : [color, ...colorOptions];

  return (
    <div className="space-y-4">
      <div>
        <div className="text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
          {iconLabel}
        </div>
        <div className="grid grid-cols-5 sm:grid-cols-9 gap-2">
          {iconOptions.map((opt) => {
            const selected = icon === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={disabled}
                onClick={() => onChangeIcon(opt.id)}
                aria-label={`Select icon ${opt.label}`}
                aria-pressed={selected}
                title={opt.label}
                className="flex items-center justify-center p-1.5 rounded-xl min-h-[42px] transition-colors"
                style={{
                  background: selected ? `${color}22` : 'var(--field)',
                  border: selected ? `1.5px solid ${color}` : '1px solid var(--edge)',
                }}
              >
                <CategoryIcon icon={opt.id} color={color} boxSize={28} size={15} />
              </button>
            );
          })}
        </div>
      </div>

      {onChangeColor && (
        <div>
          <div className="text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
            {colorLabel}
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {palette.map((c) => {
              const selected = color.toLowerCase() === c.toLowerCase();
              return (
                <button
                  key={c}
                  type="button"
                  disabled={disabled}
                  onClick={() => onChangeColor(c)}
                  aria-label={`Select color ${c}`}
                  aria-pressed={selected}
                  className="w-8 h-8 min-h-0 rounded-full transition-transform"
                  style={{
                    backgroundColor: c,
                    outline: selected ? '2px solid var(--text)' : 'none',
                    outlineOffset: 2,
                    transform: selected ? 'scale(1.08)' : undefined,
                  }}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

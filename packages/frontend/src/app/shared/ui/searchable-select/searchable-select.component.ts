import {
  Component,
  ElementRef,
  computed,
  effect,
  forwardRef,
  inject,
  input,
  output,
  signal,
  ViewChild,
} from '@angular/core';
import {
  ControlValueAccessor,
  NG_VALUE_ACCESSOR,
  FormControl,
  ReactiveFormsModule,
} from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatSelectModule } from '@angular/material/select';
import {
  MatAutocompleteModule,
  MatAutocompleteSelectedEvent,
  MatAutocompleteTrigger,
} from '@angular/material/autocomplete';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatButtonModule } from '@angular/material/button';
import { TranslocoModule, TranslocoService } from '@ngneat/transloco';

export interface LiassSearchableSelectOption {
  label?: string;
  labelKey?: string;
  value: string;
}

@Component({
  selector: 'liass-searchable-select',
  host: {
    class: 'block',
  },
  imports: [
    MatAutocompleteModule,
    MatSelectModule,
    ReactiveFormsModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatButtonModule,
    TranslocoModule,
  ],
  providers: [
    {
      multi: true,
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => LiassSearchableSelectComponent),
    },
  ],
  templateUrl: './searchable-select.component.html',
})
export class LiassSearchableSelectComponent implements ControlValueAccessor {
  @ViewChild('searchInput') private searchInput?: ElementRef<HTMLInputElement>;
  @ViewChild(MatAutocompleteTrigger) private autocompleteTrigger?: MatAutocompleteTrigger;
  readonly controlType = input<'autocomplete' | 'select'>('autocomplete');
  readonly filter = new FormControl('', { nonNullable: true });
  private readonly filterText = toSignal(this.filter.valueChanges, { initialValue: '' });
  protected readonly selectOptions = computed(() =>
    this.options().filter((option) =>
      normalizeSearch(this.optionLabel(option)).includes(normalizeSearch(this.filterText())),
    ),
  );
  protected readonly hasSelectedOption = computed(() =>
    this.selectOptions().some((option) => option.value === this.selectedValue()),
  );
  readonly emptyResultLabelKey = input('COMMON.SELECT.NO_RESULTS');
  readonly errorKey = input<string | null>(null);
  readonly icon = input<string | null>(null);
  readonly createIcon = input<string | null>(null);
  readonly createLabelKey = input<string | null>(null);
  readonly createRequested = output<void>();
  readonly labelKey = input.required<string>();
  readonly unresolvedLabelKey = input<string | null>(null);
  readonly loading = input(false);
  readonly options = input<readonly LiassSearchableSelectOption[]>([]);
  readonly searchPlaceholderKey = input('COMMON.SELECT.SEARCH_PLACEHOLDER');
  readonly showError = input(false);

  protected readonly disabled = signal(false);
  protected readonly inputValue = signal('');
  private readonly searching = signal(false);
  protected readonly selectedValue = signal<string | null>(null);
  private readonly transloco = inject(TranslocoService);

  protected readonly filteredOptions = computed(() => {
    const query = normalizeSearch(this.inputValue());
    const options = this.options();

    if (!query) {
      return options;
    }

    return options.filter((option) => normalizeSearch(this.optionLabel(option)).includes(query));
  });

  private onChange: (value: string | null) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  constructor() {
    effect(() =>
      this.disabled()
        ? this.filter.disable({ emitEvent: false })
        : this.filter.enable({ emitEvent: false }),
    );
    effect(() => {
      this.options();
      this.unresolvedLabelKey();
      if (!this.searching()) this.syncInputToSelectedValue();
    });
  }

  writeValue(value: string | null): void {
    this.searching.set(false);
    this.selectedValue.set(value || null);
    this.syncInputToSelectedValue();
  }

  registerOnChange(fn: (value: string | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this.disabled.set(isDisabled);
  }

  protected handleInput(event: Event): void {
    this.searching.set(true);
    this.inputValue.set((event.target as HTMLInputElement).value);
  }

  protected handleBlur(): void {
    this.onTouched();
    window.setTimeout(() => {
      this.searching.set(false);
      this.syncInputToSelectedValue();
    }, 100);
  }

  protected selectValue(value: string): void {
    if (!this.options().some((option) => option.value === value)) return;
    this.searching.set(false);
    this.selectedValue.set(value);
    this.onChange(value);
    this.onTouched();
    this.syncInputToSelectedValue();
  }

  protected selectOption(event: MatAutocompleteSelectedEvent): void {
    const value = `${event.option.value}`;
    this.searching.set(false);
    this.selectedValue.set(value);
    this.onChange(value);
    this.onTouched();
    this.syncInputToSelectedValue();
  }

  protected requestCreate(): void {
    if (this.disabled()) return;
    this.autocompleteTrigger?.closePanel();
    this.createRequested.emit();
  }

  focusInput(options?: FocusOptions): void {
    if (!this.disabled()) this.searchInput?.nativeElement.focus(options);
  }

  protected optionLabel(option: LiassSearchableSelectOption): string {
    return option.label ?? this.transloco.translate(option.labelKey ?? option.value);
  }

  private syncInputToSelectedValue(): void {
    const value = this.selectedValue();

    if (!value) {
      this.inputValue.set('');
      return;
    }

    const selectedOption = this.options().find((option) => option.value === value);
    this.inputValue.set(
      selectedOption
        ? this.optionLabel(selectedOption)
        : this.unresolvedLabelKey()
          ? this.transloco.translate(this.unresolvedLabelKey()!)
          : value,
    );
  }
}

function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

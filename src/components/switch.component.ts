import { Component, input, model } from '@angular/core';

@Component({
  selector: 'app-switch',
  templateUrl: './switch.component.html',
  styleUrl: './switch.component.css'
})
export class SwitchComponent {
  label = input.required<string>();
  checked = model.required<boolean>();

  onChange(e: Event) {
    const isChecked = (e.target as HTMLInputElement).checked;
    this.checked.set(isChecked);
  }
}

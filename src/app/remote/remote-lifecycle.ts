import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class RemoteLifecycle {
  // Delivered synchronously while the TV still has the Allow user gesture.
  readonly approved = new Subject<void>();
}

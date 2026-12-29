import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, ElementRef, input, output, signal, viewChild } from '@angular/core';
import type { HandsetBallot } from './party-handset';

function track(title: string, id?: string) {
  // The catalogue assembles "artist — song". Keep unstructured titles intact.
  const split = title.indexOf(' — ');
  return {
    artist: split > 0 ? title.slice(0, split) : '',
    song: split > 0 ? title.slice(split + 3) : title,
    photo: id && /^[\w-]{11}$/.test(id) ? 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg' : '',
  };
}

@Component({
  selector: 'app-ballot-panel',
  imports: [NgTemplateOutlet],
  templateUrl: './ballot-panel.html',
  styleUrl: './ballot-panel.scss',
})
export class BallotPanel {
  readonly ballot = input.required<HandsetBallot>();
  readonly host = input(false);
  readonly waiting = input(false);
  readonly disconnected = input(false);
  readonly busy = input(false);
  readonly participants = input(0);
  readonly hasCredits = input(false);
  readonly openCredits = output<void>();
  readonly qr = input('');
  readonly pick = output<number | null>();
  readonly start = output<void>();
  readonly segments = Array.from({length:16}, (_,i) => i);
  readonly visible = signal(false);
  readonly seconds = signal<number | null>(null);
  readonly gallery = viewChild<ElementRef<HTMLDialogElement>>('gallery');
  readonly showing = signal(false);
  readonly failed = signal<readonly string[]>([]);
  readonly choices = computed(() => this.ballot().options.map((t,i) => track(t,this.ballot().ids[i])));
  readonly result = computed(() => {
    const r = this.ballot().result;
    if (!r) return null;
    const a = r.winner, b = 1 - a;
    return {top:track(r.titles[a], r.id), other:track(r.titles[b]), votes:r.counts[a],
      lost:r.counts[b], tied:r.counts[a] === r.counts[b], total:r.counts[a]+r.counts[b]};
  });
  readonly phase = computed(() => {
    const b = this.ballot();
    if (this.disconnected()) return 'disconnected';
    if (b.status === 'offline' || b.status === 'refresh') return b.status;
    if (this.waiting()) return 'loading';
    return b.phase;
  });
  readonly deadline = computed(() => this.phase() === 'open' ? this.ballot().deadline : null);
  readonly disabled = computed(() => this.phase() !== 'open' || !this.ballot().allowed ||
    this.busy() || this.seconds() === 0 || this.choices().length !== 2);
  readonly hasPhotos = computed(() => this.choices().some(t => this.image(t.photo)));
  readonly round = computed(() => this.ballot().code + ':' + this.ballot().round);
  readonly fresh = signal(false);

  image(src: string) { return !!src && !this.failed().includes(src); }
  unavailable(src: string) { this.failed.update(list => [...list.slice(-3),src]); }

  constructor() {
    effect(cleanup => {
      this.visible.set(false);
      if (!['loading','offline','disconnected'].includes(this.phase())) return;
      const timer = setTimeout(() => this.visible.set(true),300);
      cleanup(() => clearTimeout(timer));
    });
    effect(cleanup => {
      const end = this.deadline();
      if (!end) { this.seconds.set(null); return; }
      let timer: ReturnType<typeof setTimeout>;
      const tick = () => {
        const left = Math.max(0,end - Date.now());
        const sec = Math.ceil(left / 1000);
        this.seconds.set(sec <= 30 ? sec : null);
        if (left) timer = setTimeout(tick, left - Math.min(30,sec-1)*1000);
      };
      tick();
      cleanup(() => clearTimeout(timer));
    });
    effect(cleanup => {
      this.round();
      this.close();
      this.fresh.set(this.shuffled());
      const timer = setTimeout(() => this.fresh.set(false), 4000);
      cleanup(() => clearTimeout(timer));
    });
    effect(() => {
      if (this.disabled() || !this.hasPhotos()) this.close();
    });
  }

  private readonly shuffled = computed(() => this.ballot().shuffled);

  open() {
    if (this.disabled()) return;
    this.showing.set(true);
    this.gallery()?.nativeElement.showModal();
  }
  close() {
    this.gallery()?.nativeElement.close();
    this.showing.set(false);
  }
  choose(index: number | null) {
    if (this.disabled()) return;
    this.close();
    this.fresh.set(false);
    if (index !== this.ballot().vote) this.pick.emit(index);
  }
}

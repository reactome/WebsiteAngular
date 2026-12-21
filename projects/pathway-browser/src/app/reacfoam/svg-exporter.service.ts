import { computed, Injectable, untracked, inject } from '@angular/core';
import { AnalysisService } from '../services/analysis.service';
import { DownloadOptions } from '../services/download.service';
import { Context } from 'svgcanvas';
import { ReacfoamService } from './reacfoam.service';
import { ReacfoamComponent } from './reacfoam.component';
import { UrlStateService } from '../services/url-state.service';
import { EhldComponent } from '../ehld/ehld.component';
import { EhldService } from '../services/ehld.service';

interface DecorationStyle {
  surface: string;
  onSurface: string;
  primary: string;
  onPrimary: string;
  sw: number;
  decorationSize: number;
}

interface DecorationDimensions {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface DecorationOutput {
  css: string;
  elements: string;
}

/**
 * A frame's style. A property kept as undefined is one the element lost, and
 * still counts as a change from the frame before, so it is not left out.
 */
type FrameStyle = Record<string, string | undefined>;

type FrameDiff = {
  frame: number; // the frame at which the property changes
  style: FrameStyle;
};

type Padding = { left: number; right: number; top: number; bottom: number };

@Injectable({
  providedIn: 'root',
})
export class SvgExporterService {
  private analysis = inject(AnalysisService);
  private reacfoam = inject(ReacfoamService);
  private state = inject(UrlStateService);
  private ehld = inject(EhldService);

  style!: DecorationStyle;
  options!: DownloadOptions & { halfTransition: number; totalTime: number };

  readonly hasExpressionFilter = computed(
    () =>
      this.state.minExpressionFilter() !== undefined ||
      this.state.maxExpressionFilter() !== undefined ||
      this.state.gsaFilter().length > 1
  );
  readonly isReacfoamLayoutChanging = computed(
    () => this.state.filterViewMode() !== 'overview' && this.hasExpressionFilter()
  );
  readonly select = computed(() => this.state.select());

  async exportReacfoam(reacfoam: ReacfoamComponent, options: DownloadOptions): Promise<string> {
    const { decorationSize } = this.initExport(options);
    const foamtree = untracked(reacfoam.foamTree);
    // None until the map has been made and laid out: an export then would be empty.
    const geometry = foamtree?.get('geometry', foamtree.get('dataObject'));
    if (!foamtree || !geometry) throw new Error('The pathway map has not been laid out yet.');

    const width = geometry.boxWidth;
    const height = geometry.boxHeight;

    const ctx = new Context(width, height);

    // Optional: for the duration of the export, set the groupMinDiameter and
    // groupLabelMinFontSize options to 0 to ensure that all labels and groups are visible.
    const groupLabelMinFontSize = foamtree.get('groupLabelMinFontSize');
    const groupMinDiameter = foamtree.get('groupMinDiameter');
    foamtree.set('groupLabelMinFontSize', 0);
    foamtree.set('groupMinDiameter', 0);

    let svg: SVGSVGElement | undefined;
    let css = '';
    let padding: Padding;

    const samples = untracked(this.analysis.samples);
    if (samples.length === 0 || !options.animate) {
      await this.waitFor(() => !untracked(reacfoam.relaxing), 50);
      foamtree.drawTo(ctx);
      svg = ctx.getSvg();
      if (!svg) throw new Error('Failed to generate SVG');
      const result = this.addStaticTitle(svg, width, height, decorationSize, css);
      css = result.css;
      padding = result.padding;
    } else {
      const initSample = untracked(this.state.sample);
      const idToSampleStyle = new Map<string, FrameStyle[]>();
      const frames: SVGGElement[] = [];

      for (const sample of samples) {
        this.state.sample.set(sample);
        await this.waitFor(() => reacfoam.currentSample === sample, 50);
        await this.waitFor(() => !untracked(reacfoam.relaxing), 50);

        foamtree.drawTo(ctx);
        svg = ctx.getSvg();
        if (!svg) throw new Error('Failed to generate SVG');
        if (untracked(this.isReacfoamLayoutChanging)) {
          const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          svg.childNodes.forEach((child) => g.appendChild(child.cloneNode(true)));
          frames.push(g);
        } else {
          // Layout not changing ==> Can compress by position
          this.generateIdsAndApply(svg, '', (element, id) => {
            if (element.nodeName === 'path' || element.nodeName === 'text') {
              const samples = idToSampleStyle.get(id) || [];
              samples.push({
                fill: element.getAttribute('fill') || undefined,
                stroke: element.getAttribute('stroke') || undefined,
              });
              idToSampleStyle.set(id, samples);
            }
          });
        }
      }

      // Restore the original options.
      this.state.sample.set(initSample);

      if (untracked(this.isReacfoamLayoutChanging)) {
        svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        frames.forEach((frame, i) => {
          css += this.generateRawKeyframes(frame, i);
          svg?.append(frame);
        });
      } else {
        this.compressFrameStyles(idToSampleStyle).forEach((diffs, id) => {
          css += this.generateCompressedKeyframes(id, diffs);
        });
      }
      // Each sample drew one, and there is at least one sample.
      if (!svg) throw new Error('Failed to generate SVG');

      const result = this.addTitle(svg, width, height, options, css);
      css = result.css;
      padding = result.padding;
    }

    foamtree.set('groupLabelMinFontSize', groupLabelMinFontSize);
    foamtree.set('groupMinDiameter', groupMinDiameter);

    const result = this.addLegend(svg, width, height, decorationSize, css, padding, options);
    css = result.css;
    padding = result.padding;
    return this.finalizeSVG(svg, width, height, padding, css);
  }

  async exportEHLD(ehld: EhldComponent, options: DownloadOptions): Promise<string> {
    const { decorationSize } = this.initExport(options);
    const initialSvg = document.querySelector('#ehld svg') as SVGSVGElement;

    this.ehld.getInlineStyles(initialSvg, this.select());

    const width = initialSvg.getBoundingClientRect().width;
    const height = initialSvg.getBoundingClientRect().height;
    let svg: SVGSVGElement | undefined;
    let css = '';
    let padding: Padding;
    const samples = untracked(this.analysis.samples);

    if (samples.length === 0 || !options.animate) {
      svg = initialSvg.cloneNode(true) as SVGSVGElement;
      const result = this.addStaticTitle(svg, width, height, decorationSize, css);
      css = result.css;
      padding = result.padding;
    } else {
      const initSample = untracked(this.state.sample);
      const idToSampleStyle = new Map<string, FrameStyle[]>();
      const patternIdToContent = new Map<string, string[]>();

      for (const [sampleIndex, sample] of samples.entries()) {
        this.state.sample.set(sample);
        await this.waitFor(() => ehld.currentSample === sample, 500);

        const currentSvg = document.querySelector('#ehld svg') as SVGSVGElement;
        this.ehld.getInlineStyles(currentSvg, this.select());

        // collect all <pattern> and overlays
        this.collectPatternContents(currentSvg, sampleIndex, patternIdToContent);
        this.collectOverlayStyles(currentSvg, sampleIndex, idToSampleStyle);
      }
      // Restore the original options.
      this.state.sample.set(initSample);

      // Gone if the reader left the diagram while its samples were drawn.
      const shown = document.querySelector('#ehld svg')?.cloneNode(true);
      if (!(shown instanceof SVGSVGElement)) throw new Error('The diagram is no longer on screen');
      svg = shown;
      const animationDuration = `${this.options.totalTime}s`;
      let defs = shown.querySelector('defs');
      if (!defs) {
        defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
        shown.prepend(defs);
      }

      // build animation
      patternIdToContent.forEach((patterns, patternId) => {
        const uniquePatterns = [...new Set(patterns)];
        if (uniquePatterns.length <= 1) return;

        // Get the original pattern to copy attributes
        const originalPattern = shown.querySelector<SVGPatternElement>(
          `pattern[id="${patternId}"]`
        );
        if (!originalPattern) return;
        const contentToIndexId = this.createVersionedPatterns(
          originalPattern,
          uniquePatterns,
          defs
        );
        const keyframeName = `kf_${this.sanitizeId(patternId)}`;
        const patternKeyframes = this.generatePatternKeyframes(
          patternId,
          // Every content has its pattern: they were made from these contents.
          patterns.map((content) => contentToIndexId.get(content) ?? patternId)
        );
        css += patternKeyframes;
        // find all overlay rects that use this pattern and apply animation
        this.applyPatternAnimation(shown, patternId, keyframeName, animationDuration);
      });

      const result = this.addTitle(svg, width, height, options, css);
      css = result.css;
      padding = result.padding;
    }

    const result = this.addLegend(svg, width, height, decorationSize, css, padding, options);
    css = result.css;
    padding = result.padding;
    return this.finalizeSVG(svg, width, height, padding, css);
  }

  private waitFor(checker: () => boolean, interval = 50): Promise<void> {
    return new Promise((resolve) => {
      const check = () => {
        if (checker()) {
          resolve();
        } else {
          setTimeout(check, interval); // check again in X ms
        }
      };
      check();
    });
  }

  private async embedFontInSvg(svgElement: SVGSVGElement, fontUrl: string) {
    const res = await fetch(fontUrl);
    const buffer = await res.arrayBuffer();
    const base64 = btoa(String.fromCharCode(...new Uint8Array(buffer)));

    const style = `
    @font-face {
      font-family: 'Roboto';
      src: url(data:font/ttf;base64,${base64}) format('truetype');
    }
  `;

    const styleEl = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    styleEl.textContent = style;
    svgElement.insertBefore(styleEl, svgElement.firstChild);
    return svgElement;
  }

  private generateIdsAndApply(
    element: SVGElement,
    id: string,
    apply: (element: SVGElement, id: string) => void
  ) {
    element.setAttribute('id', id);
    apply(element, id);
    const children = element.children;
    for (let i = 0; i < children.length; i++) {
      const child = children[i] as SVGElement;
      const path = id.length > 0 ? `${id}-` : '';
      const childId = `${child.nodeName.toLowerCase()}${i}`;
      this.generateIdsAndApply(child, path + childId, apply);
    }
  }

  private compressFrameStyles(
    idToSampleStyle: Map<string, FrameStyle[]>
  ): Map<string, FrameDiff[]> {
    const compressed = new Map<string, FrameDiff[]>();
    idToSampleStyle.forEach((frameStyles, id) => {
      let currentStyle = frameStyles[0] ?? {};
      const diffs = [{ frame: 0, style: currentStyle }] as FrameDiff[];

      for (const [i, frameStyle] of frameStyles.entries()) {
        if (i === 0) continue;
        const diff = this.getStyleDiff(currentStyle, frameStyle);
        if (Object.keys(diff).length > 0) {
          diffs.push({ frame: i, style: diff });

          currentStyle = frameStyle;
        }
      }
      // Don't animate never-changing properties
      if (diffs.length > 1) compressed.set(id, diffs);
    });
    return compressed;
  }

  private getStyleDiff(prev: FrameStyle, curr: FrameStyle) {
    const diff: FrameStyle = {};
    Object.keys(curr).forEach((key) => {
      if (prev[key] !== curr[key]) diff[key] = curr[key];
    });
    return diff;
  }

  private sanitizeId(id: string) {
    return id.replace(/[^a-zA-Z0-9_-]/g, '_'); // valid CSS name
  }

  private generateRawKeyframes(frame: SVGGElement, i: number): string {
    const id = `frame-${i}`;
    frame.setAttribute('id', id);
    const appear = this.calcTransitionTime(i);
    const disappear = this.calcTransitionTime(i + 1);

    const kfName = `kf_frame_${i}`;
    let keyframes = `@keyframes ${kfName} {\n`;
    keyframes += `  ${appear.start}% {opacity:0;}\n`;
    keyframes += `  ${appear.stop}% {opacity:1;}\n`;
    keyframes += `  ${disappear.start}% {opacity:1;}\n`;
    keyframes += `  ${disappear.stop}% {opacity:0;}\n`;
    keyframes += `}\n`;
    keyframes += `#${id} { animation: ${kfName} ${this.options.totalTime}s linear infinite; opacity: 0;}\n\n`;

    return keyframes;
  }

  private generatePatternKeyframes(patternId: string, versionIds: string[]): string {
    if (versionIds.length === 0) return '';
    const keyframeName = `kf_${this.sanitizeId(patternId)}`;
    let keyframes = `@keyframes ${keyframeName} {\n`;

    versionIds.forEach((versionId, i) => {
      const { start, stop } = this.calcTransitionTime(i);
      keyframes += `  ${start}% { fill: url(#${versionId}); }\n`;
      keyframes += `  ${stop}% { fill: url(#${versionId}); }\n`;
    });
    keyframes += `}\n\n`;
    return keyframes;
  }

  private generateCompressedKeyframes(id: string, diffs: FrameDiff[]): string {
    const keyframeName = `kf_${this.sanitizeId(id)}`;
    let keyframes = `@keyframes ${keyframeName} {\n`;
    const lastValues: FrameStyle = { ...diffs.at(-1)?.style }; // start with the last value as it loops

    diffs.forEach((diff, _i) => {
      const { start, stop } = this.calcTransitionTime(diff.frame);
      // start of transition: previous value
      keyframes += `  ${start}% {\n`;
      Object.entries(diff.style).forEach(([prop, value]) => {
        if ((lastValues[prop] ?? value) === undefined) return;
        keyframes += `${prop}: ${lastValues[prop] ?? value};\n`;
      });
      keyframes += `}\n`;

      keyframes += `  ${stop}% {`;
      Object.entries(diff.style).forEach(([prop, value]) => {
        if (value === undefined) return;
        keyframes += `${prop}: ${value};\n`;
        lastValues[prop] = value;
      });
      keyframes += `}\n`;
    });

    keyframes += `}\n\n`;
    keyframes += `#${id} { animation: ${keyframeName} ${this.options.totalTime}s linear infinite; }\n\n`;

    return keyframes;
  }

  private generateAnalysisLegend({ x, y, height }: DecorationDimensions): DecorationOutput {
    const { onSurface, sw, decorationSize } = this.style;
    const gWidth = decorationSize;
    const fontSize = 12;
    const output = {
      //language=css
      css: `.legend-label {
        font-size: ${fontSize}px;
        font-family: Roboto, sans-serif;
        fill: ${onSurface};
        dominant-baseline: middle;
        text-anchor: start;
      }
      `,
      elements: '',
    };

    output.elements += this.analysis.palette().getSvgGradient('analysis-grad', 'top');
    output.elements += `<rect x="${x + sw / 2}" y="${y + sw / 2}" width="${gWidth - sw}" height="${height - sw}" rx="${gWidth / 2}" fill="url(#analysis-grad)"/>`;
    const labelX = x + gWidth + sw;
    const labels = this.analysis.isGSARegulation()
      ? [
          `<tspan dy="${fontSize}" x="${labelX}">Sig. Up</tspan><tspan dy="${fontSize}" x="${labelX}">Regulated</tspan>`,
          `<tspan dy="${fontSize}" x="${labelX}">Up</tspan><tspan dy="${fontSize}" x="${labelX}">Regulated</tspan>`,
          `<tspan dy="${fontSize}" x="${labelX}">Not</tspan><tspan dy="${fontSize}" x="${labelX}">Regulated</tspan>`,
          `<tspan dy="${fontSize}" x="${labelX}">Down</tspan><tspan dy="${fontSize}" x="${labelX}">Regulated</tspan>`,
          `<tspan dy="${fontSize}" x="${labelX}">Sig. Down</tspan><tspan dy="${fontSize}" x="${labelX}">Regulated</tspan>`,
        ]
      : [
          (this.analysis.palette().domainRange[1] ?? 0).toFixed(2),
          (this.analysis.palette().domainRange[0] ?? 0).toFixed(2),
        ];

    const labelSpace = (height * (4 / 5)) / (labels.length - 1);
    labels.forEach((label, i) => {
      const labelId = `label-${i}`;
      let pos: number;
      if (labels.length === 2) {
        pos = i === 0 ? gWidth / 2 : height - gWidth / 2;
      } else {
        pos = y + labelSpace * (i + 0.5) - fontSize;
      }

      output.elements += `<text id="${labelId}" x="${x + gWidth + sw}" y="${pos}" class="legend-label">${this.escapeXml(label)}</text>\n`;
    });

    return output;
  }

  private generateTimeline(
    titles: string[],
    { x, y, width, height }: DecorationDimensions
  ): DecorationOutput {
    const tlHeight = this.style.decorationSize;
    const { primary, onPrimary, onSurface } = this.style;

    const fontSize = 12;
    const output = {
      //language=css
      css: `.title {
        font-size: ${fontSize}px;
        font-family: Roboto, sans-serif;
        fill: ${onSurface};
        dominant-baseline: middle;
        opacity: 0;
        text-anchor: middle;
      }

      .ignore-event {
        pointer-events: none;
      }  `,
      elements: '',
    };

    const sw = this.style.sw;
    const dotSize = height / 6 + sw / 2;
    const tlStart = x + tlHeight;
    const tlWidth = width - tlStart - 0.5 * tlHeight;
    const dotSpace = tlWidth / titles.length;

    output.elements += `<rect x="${x + sw / 2}" y="${y + sw / 2}" width="${width - sw}" height="${tlHeight - sw}" fill="${primary}" fill-opacity="0.5" rx="${tlHeight / 2}"/>`;
    output.elements += `<line id="timeline-bg" x1="${tlStart}" y1="${y + tlHeight / 2}" x2="${width - tlHeight / 2}" y2="${y + tlHeight / 2}" stroke="${onPrimary}" stroke-width="${3 * sw}" stroke-linecap="round"/>`;

    titles.forEach((title, i) => {
      const appear = this.calcTransitionTime(i);
      const disappear = this.calcTransitionTime(i + 1);

      const titleId = `title-${i}`;
      output.elements += `<text id="${titleId}" x="${tlStart + dotSpace * (i + 0.5) - dotSize / 2}" y="${y + tlHeight + sw + fontSize / 2}" class="title center">${this.escapeXml(title)}</text>\n`;

      const titleKFName = `kf_title_${i}`;
      let keyframes = `@keyframes ${titleKFName} {\n`;
      keyframes += `  ${appear.mid}% {opacity:0;}\n`;
      keyframes += `  ${appear.stop}% {opacity:1;}\n`;
      keyframes += `  ${disappear.start}% {opacity:1;}\n`;
      keyframes += `  ${disappear.mid}% {opacity:0;}\n`;
      keyframes += `}\n`;
      keyframes += `#${titleId} { animation: ${titleKFName} ${this.options.totalTime}s linear infinite; }\n\n`;

      const dotId = `dot-${i}`;
      output.elements += `<rect id="${dotId}" x="${tlStart + dotSpace * (i + 1) - (dotSize * 3) / 4}" y="${(y + tlHeight / 2 - dotSize / 2).toFixed(3)}" width="${dotSize.toFixed(3)}" height="${dotSize.toFixed(3)}" rx="${dotSize.toFixed(3)}" fill="${primary}" stroke="${onPrimary}" stroke-width="${sw}"/>`;

      const dotFKName = `kf_dot_${i}`;
      keyframes += `@keyframes ${dotFKName} {\n`;
      keyframes += `  0% {fill:${onPrimary};}\n`;
      keyframes += `  ${disappear.start}% {fill:${onPrimary};}\n`;
      keyframes += `  ${disappear.mid}% {fill:${primary};}\n`;
      keyframes += `  100% {fill:${primary};}\n`;
      keyframes += `}\n`;
      keyframes += `#${dotId} { animation: ${dotFKName} ${this.options.totalTime}s linear infinite; }\n\n`;

      output.css += keyframes;
    });

    output.elements += `<rect id="pause-button" x="${x + sw / 2}" y="${y + sw / 2}" width="${tlHeight - sw}" height="${tlHeight - sw}" fill="${primary}" stroke="${onPrimary}" stroke-width="${sw}" rx="${tlHeight / 2}"><title>Play / pause</title></rect>`;

    // Both icons ship; which one shows is a class on the root, so the button
    // says what clicking it will do rather than what the animation is doing.
    const barLeft = x + tlHeight / 2 - (1 / 10) * tlHeight;
    const barRight = x + tlHeight / 2 + (1 / 10) * tlHeight;
    output.elements += `<g id="icon-pause" class="ignore-event">`;
    output.elements += `<line x1="${barLeft}" x2="${barLeft}" y1="${y + (1 / 3) * tlHeight}" y2="${y + (2 / 3) * tlHeight}" stroke="${onPrimary}" stroke-width="${sw}"/>`;
    output.elements += `<line x1="${barRight}" x2="${barRight}" y1="${y + (1 / 3) * tlHeight}" y2="${y + (2 / 3) * tlHeight}" stroke="${onPrimary}" stroke-width="${sw}"/>`;
    output.elements += `</g>`;

    const playLeft = x + tlHeight / 2 - (1 / 8) * tlHeight;
    const playRight = x + tlHeight / 2 + (1 / 6) * tlHeight;
    output.elements += `<g id="icon-play" class="ignore-event">`;
    output.elements += `<path d="M ${playLeft} ${y + (1 / 3) * tlHeight} L ${playRight} ${y + tlHeight / 2} L ${playLeft} ${y + (2 / 3) * tlHeight} Z" fill="${onPrimary}"/>`;
    output.elements += `</g>`;

    output.elements += `<line id="timeline" x1="${tlStart}" y1="${y + tlHeight / 2}" x2="${width - tlHeight / 2}" y2="${y + tlHeight / 2}" stroke="${primary}" stroke-width="${sw}" stroke-linecap="round"/>`;
    output.css += `@keyframes drawLine { to { stroke-dashoffset: 0; } }\n`;
    output.css += `#timeline { animation: drawLine ${this.options.totalTime}s linear infinite; stroke-dasharray: ${tlWidth}; stroke-dashoffset: ${tlWidth};}\n`;

    // One click target per sample, added last so they sit above the line and the
    // dots. Each carries its own <title>, which is the browser's own tooltip and
    // needs no script: hovering says where a click will take you even in a viewer
    // that will not run one.
    titles.forEach((title, i) => {
      const at = ((i + 0.5) * this.options.timePerFrame).toFixed(3);
      output.elements +=
        `<rect class="segment" data-time="${at}" x="${(tlStart + dotSpace * i).toFixed(3)}" ` +
        `y="${y + sw / 2}" width="${dotSpace.toFixed(3)}" height="${tlHeight - sw}" ` +
        `fill="${onPrimary}" fill-opacity="0">` +
        `<title>${this.escapeXml(title)}</title></rect>\n`;
    });

    //language=css
    output.css += `
      #pause-button, .segment { cursor: pointer; }
      .segment:hover { fill-opacity: 0.25; }
      #icon-play { display: none; }

      /* Set by the controls script, so a paused animation looks paused. */
      svg.paused * { animation-play-state: paused !important; }
      svg.paused #icon-pause { display: none; }
      svg.paused #icon-play { display: inline; }

      /* No script: hovering the button is the only way to hold the animation
         still, which is what this did before clicking was possible. The script
         marks the root so the two do not fight. */
      svg:not(.js-controls):has(#pause-button:hover) * {
        animation-play-state: paused !important;
      }
    `;
    return output;
  }

  private generateTitle(
    titles: string[],
    { x, y, width, height }: DecorationDimensions
  ): DecorationOutput {
    const { sw, onSurface } = this.style;
    const fontSize = height - 2 * sw;
    const output = {
      //language=css
      css: `.title {
        font-size: ${fontSize}px;
        font-family: Roboto, sans-serif;
        fill: ${onSurface};
        dominant-baseline: middle;
        text-anchor: middle;
      }`,
      elements: '',
    };

    titles.forEach((title, i) => {
      const appear = this.calcTransitionTime(i);
      const disappear = this.calcTransitionTime(i + 1);

      const titleId = `title-${i}`;
      output.elements += `<text id="${titleId}" x="${x + width / 2}" y="${y + height / 2}" class="title center">${this.escapeXml(title)}</text>\n`;

      if (titles.length > 1) {
        // Only add animation if more than one title is available
        const titleKFName = `kf_title_${i}`;
        let keyframes = `@keyframes ${titleKFName} {\n`;
        keyframes += `  ${appear.mid}% {opacity:0;}\n`;
        keyframes += `  ${appear.stop}% {opacity:1;}\n`;
        keyframes += `  ${disappear.start}% {opacity:1;}\n`;
        keyframes += `  ${disappear.mid}% {opacity:0;}\n`;
        keyframes += `}\n`;
        keyframes += `#${titleId} { animation: ${titleKFName} ${this.options.totalTime}s linear infinite; opacity: 0;}\n\n`;

        output.css += keyframes;
      }
    });

    return output;
  }

  /**
   * Text safe to put in the SVG, which is XML rather than HTML.
   *
   * Sample names come from whatever the user uploaded, and a column called "A&B"
   * produced a document that no viewer would open at all -- the failure is the
   * whole file, not the one label.
   */
  private escapeXml(text: string) {
    const entities: Record<string, string> = {
      '<': '&lt;',
      '>': '&gt;',
      '&': '&amp;',
      "'": '&apos;',
      '"': '&quot;',
    };
    return String(text).replace(/[<>&'"]/g, (character) => entities[character] ?? character);
  }

  /**
   * The script that makes the timeline clickable.
   *
   * The animation is CSS keyframes, so seeking means reaching for the animations
   * themselves: the Web Animations API exposes each one's currentTime, and
   * setting it on all of them at once moves the whole picture to that sample.
   * Pausing is a class on the root as well as a call on each animation -- the
   * class alone holds the picture still in a browser too old for the API, so
   * play/pause degrades to working while only seeking is lost.
   *
   * Added as a DOM node with textContent rather than as serialised markup: the
   * serialiser escapes the angle brackets and ampersands for us, and a script
   * built by string concatenation into an XML document is one stray `&&` away
   * from a file that will not parse.
   *
   * A script in an SVG runs when the file is opened as a document. Inside an
   * <img>, or in most viewers embedding it, it does not -- which is why the
   * hover fallback and the native <title> tooltips carry the no-script case.
   */
  private addTimelineControls(svg: SVGSVGElement) {
    const script = document.createElementNS('http://www.w3.org/2000/svg', 'script');
    script.setAttribute('data-generated', 'true');
    script.textContent = `
(function () {
  var button = document.getElementById('pause-button');
  if (!button) return;
  var root = button.ownerSVGElement;
  if (!root) return;

  // Tells the stylesheet to stop pausing on hover: clicking is the control now.
  //
  // classList, not setAttribute with a split and a join: this text lives in a
  // TypeScript template literal, where a backslash is the template's escape
  // before it is ever the regex's. A /\\s+/ written the obvious way reached the
  // file as /s+/ and split the class list on the letter s, so "js-controls"
  // became "j -control".
  root.classList.add('js-controls');

  function animations() {
    if (root.getAnimations) return root.getAnimations({ subtree: true });
    if (document.getAnimations) return document.getAnimations();
    return [];
  }

  var paused = false;
  button.addEventListener('click', function () {
    paused = !paused;
    root.classList.toggle('paused', paused);
    animations().forEach(function (animation) {
      try {
        if (paused) animation.pause();
        else animation.play();
      } catch (ignored) {}
    });
  });

  var segments = root.querySelectorAll('.segment');
  Array.prototype.forEach.call(segments, function (segment) {
    segment.addEventListener('click', function () {
      var at = parseFloat(segment.getAttribute('data-time')) * 1000;
      if (!isFinite(at)) return;
      animations().forEach(function (animation) {
        try {
          animation.currentTime = at;
        } catch (ignored) {}
      });
    });
  });
})();
`;
    svg.append(script);
  }

  private calcTransitionTime(frame: number) {
    const frameTime = frame * this.options.timePerFrame;
    const changePercent = (frameTime / this.options.totalTime) * 100;
    const start =
      (changePercent - (this.options.halfTransition / this.options.totalTime) * 100 + 100) % 100;
    const stop =
      (changePercent + (this.options.halfTransition / this.options.totalTime) * 100) % 100;
    return { start: start.toFixed(2), stop: stop.toFixed(2), mid: changePercent.toFixed(2) };
  }

  private addElementToSVG(id: string, elements: string, svg: SVGSVGElement) {
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.setAttribute('data-generated', 'true');
    g.setAttribute('id', id);
    g.innerHTML = elements;
    svg.append(g);
    return g;
  }

  private measureGroup(g: SVGGElement, svgWidth: number, svgHeight: number, css: string) {
    g = g.cloneNode(true) as SVGGElement;
    // create a hidden svg container
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    svg.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
    svg.setAttribute('width', svgWidth + 'px');
    svg.setAttribute('height', svgHeight + 'px');
    svg.style.position = 'absolute';
    svg.style.left = '-9999px'; // offscreen
    svg.style.top = '-9999px';

    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.setAttribute('data-generated', 'true');
    style.textContent = css; // your generated CSS
    svg.prepend(style);

    document.body.appendChild(svg);
    svg.appendChild(g);

    // Removed even when measuring throws: the render service draws many figures
    // on one page, and every host left on `body` stays for all that follow.
    try {
      return g.getBBox({ stroke: true, clipped: false, fill: true, markers: true });
    } finally {
      svg.remove();
    }
  }

  private collectPatternContents(
    svg: SVGSVGElement,
    sampleIndex: number,
    map: Map<string, string[]>
  ) {
    svg.querySelectorAll('defs pattern').forEach((p) => {
      const id = p.id;
      if (!id) return;
      const list = map.get(id) || [];
      list[sampleIndex] = p.innerHTML;
      map.set(id, list);
    });
  }

  private collectOverlayStyles(
    svg: SVGSVGElement,
    sampleIndex: number,
    map: Map<string, { fill?: string }[]>
  ) {
    const overlays = svg.querySelectorAll(
      // .analysis-info-container matches nothing today: that class is applied only
      // to an analysis box the illustration gives a <text> label to, and no
      // published EHLD has one (28 ANALINFO groups across four of them, zero
      // labels). Kept rather than trimmed because it is the same condition that
      // gates the box being drawn at all -- see showAnalysisInfo in ehld.service.
      'g[id^="OVERLAY-"] rect, .analysis-info-container rect'
    ) as NodeListOf<SVGSVGElement>;
    overlays.forEach((rect) => {
      const overlayId = rect.parentElement?.id;
      if (!overlayId) return;
      const list = map.get(overlayId) || [];
      list[sampleIndex] = { fill: rect.style.fill };
      map.set(overlayId, list);
    });
  }

  private createVersionedPatterns(
    basePattern: SVGPatternElement,
    contents: string[],
    defs: SVGDefsElement
  ): Map<string, string> {
    const map = new Map<string, string>();
    contents.forEach((content, i) => {
      const id = `${basePattern.id}-s${i}`;
      map.set(content, id);

      const newPattern = document.createElementNS('http://www.w3.org/2000/svg', 'pattern');
      newPattern.setAttribute('id', id);

      Array.from(basePattern.attributes).forEach((attr) => {
        if (attr.name !== 'id') newPattern.setAttribute(attr.name, attr.value);
      });
      newPattern.innerHTML = content;
      defs.appendChild(newPattern);
    });
    return map;
  }

  private applyPatternAnimation(
    svg: SVGSVGElement,
    patternId: string,
    keyframeName: string,
    duration: string
  ) {
    const rects = svg.querySelectorAll(
      // .analysis-info-container matches nothing today: that class is applied only
      // to an analysis box the illustration gives a <text> label to, and no
      // published EHLD has one (28 ANALINFO groups across four of them, zero
      // labels). Kept rather than trimmed because it is the same condition that
      // gates the box being drawn at all -- see showAnalysisInfo in ehld.service.
      'g[id^="OVERLAY-"] rect, .analysis-info-container rect'
    ) as NodeListOf<SVGSVGElement>;
    rects.forEach((rect) => {
      const fillAttr = rect.getAttribute('fill');
      const styleAttr = rect.getAttribute('style') || '';
      const usesPattern = fillAttr === `url(#${patternId})` || styleAttr.includes(`#${patternId}`);
      if (!usesPattern) return;

      const existing = rect.style.animation;
      const newAnim = `${keyframeName} ${duration} linear infinite`;
      rect.style.animation = existing ? `${existing}, ${newAnim}` : newAnim;
    });
  }

  private initExport(options: DownloadOptions) {
    this.options = {
      ...options,
      halfTransition: options.transitionTime / 2,
      totalTime: this.analysis.samples().length * options.timePerFrame,
    };
    const decorationSize = 25;
    this.style = {
      surface: this.reacfoam.surfaceColor().hex(),
      onSurface: this.reacfoam.onSurfaceColor().hex(),
      primary: this.reacfoam.primaryColor().hex(),
      onPrimary: this.reacfoam.onPrimaryColor().hex(),
      sw: decorationSize / 18,
      decorationSize,
    };

    return { decorationSize };
  }

  private async finalizeSVG(
    svg: SVGSVGElement,
    width: number,
    height: number,
    padding: Padding,
    css: string
  ) {
    const { left, right, top, bottom } = padding;

    const animStyle = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    animStyle.setAttribute('data-generated', 'true');
    animStyle.textContent = css; // your generated CSS
    svg.prepend(animStyle);

    svg.setAttribute(
      'viewBox',
      `${-left} ${-top} ${width + left + right} ${height + top + bottom}`
    );
    svg.removeAttribute('width');
    svg.removeAttribute('height');
    svg.style.background = this.reacfoam.surfaceColor().hex();

    // // Get the serialized SVG representation of the visualization.
    await this.embedFontInSvg(
      svg,
      'https://fonts.gstatic.com/s/roboto/v49/KFO7CnqEu92Fr1ME7kSn66aGLdTylUAMa3yUBHMdazQ.woff2'
    );
    const blob = new Blob([new XMLSerializer().serializeToString(svg)], {
      type: 'image/svg+xml;charset=utf-8',
    });
    return URL.createObjectURL(blob);
  }

  private addStaticTitle(
    svg: SVGSVGElement,
    width: number,
    height: number,
    decorationSize: number,
    existingCSS = ''
  ) {
    let css = existingCSS;
    const padding: Padding = { left: 0, right: 0, top: 0, bottom: 0 };
    if (untracked(this.analysis.result)) {
      // Add title only on analysis
      const title = this.generateTitle([this.state.sample() || 'FDR'], {
        x: 0,
        y: height,
        height: decorationSize,
        width: width,
      });
      css += title.css;
      const titleGroup = this.addElementToSVG('title', title.elements, svg);
      const bbox = this.measureGroup(titleGroup, width, height, css);
      padding.bottom = bbox.height;
      padding.left = Math.max(-bbox.x + this.style.sw, 0);
      padding.right = Math.max(bbox.width - padding.left - width + this.style.sw, 0);
    }
    return { css, padding };
  }

  private addLegend(
    svg: SVGSVGElement,
    width: number,
    height: number,
    decorationSize: number,
    exsitingCSS = '',
    existingPadding: Padding,
    options: DownloadOptions
  ) {
    let css = exsitingCSS;
    const padding = { ...existingPadding };
    if (this.analysis.result() && options.includeLegend) {
      const legend = this.generateAnalysisLegend({
        x: width,
        y: 0,
        width: decorationSize,
        height: height,
      });
      css += legend.css;
      const legendElement = this.addElementToSVG('legend-group', legend.elements, svg);
      padding.right = Math.max(
        padding.right,
        this.measureGroup(legendElement, width, height, css).width + 2 * this.style.sw
      );
    }
    return { css, padding };
  }

  private addTitle(
    svg: SVGSVGElement,
    width: number,
    height: number,
    options: DownloadOptions,
    existingCSS = ''
  ) {
    let css = existingCSS;
    const padding: Padding = { left: 0, right: 0, top: 0, bottom: 0 };

    const decorationSize = this.style.decorationSize;
    const samples = untracked(this.analysis.samples);

    const timelineHeight = (decorationSize * 3) / 2;
    const title = options.includeTimeline
      ? this.generateTimeline(samples, { x: 0, y: height, height: timelineHeight, width: width })
      : this.generateTitle(samples, { x: 0, y: height, height: decorationSize, width: width });
    css += title.css;
    const titleGroup = this.addElementToSVG('title-group', title.elements, svg);
    if (options.includeTimeline) this.addTimelineControls(svg);

    // Add space for labels
    const bbox = this.measureGroup(titleGroup, width, height, css);
    padding.bottom = bbox.height;
    padding.left = Math.max(-bbox.x + this.style.sw, 0);
    padding.right = Math.max(bbox.width - padding.left - width + this.style.sw, 0);
    return { css, padding };
  }
}

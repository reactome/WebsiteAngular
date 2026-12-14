/*
 * Reactome pathway diagram: the script partners include.
 *
 *   <script src="https://reactome.org/embed/diagram/v1/reactome-diagram.js"></script>
 *   <reactome-diagram pathway="R-HSA-69620"></reactome-diagram>
 *
 * Hand-written and classic on purpose. The diagram itself is an ES module build
 * (main.js and its chunks) -- Angular's builder always splits, so it cannot be
 * loaded by a plain <script> tag, which is what partners already have. This
 * loads it for them, from wherever this file was loaded from.
 *
 * It also puts the fonts in the page: a shadow root ignores @font-face, so the
 * diagram's typeface and icon fonts have to be registered on the document.
 *
 * And it defines window.Reactome.Diagram, the old diagram widget's interface
 * (contracts/legacy-widget-api.md), so a site written for that widget switches
 * by changing only its script's address. Defined here, synchronously, because
 * such sites poll for `Reactome` and call create() the moment it appears.
 */
(function () {
  // One scope for the whole file: nothing of ours but Reactome on the window.
  (function () {
    defineLegacyWidget();

    // Included twice: harmless. Told by the module script the first copy added,
    // rather than by a global of ours on the partner's window.
    if (document.querySelector('script[data-reactome-diagram]')) return;

    var script = document.currentScript;
    var base = script && script.src ? script.src.replace(/[^/]*$/, '') : '';
    // Served at the old widget's address as well, which pages written for it
    // still load (AllianceGenome's gene pages): the diagram's code is not there
    // but at this file's own address, on the same host. Matched in any case, as
    // the server matches the address.
    if (/\/DiagramJs\/diagram\/diagram\.nocache\.js(\?|#|$)/i.test(script ? script.src : '')) {
      base = new URL('/embed/diagram/v1/', script.src).href;
    }

    var fonts = [
      'https://fonts.googleapis.com/css2?family=Roboto:wght@300;400;500&family=Roboto+Mono:wght@400;700&display=swap',
    ];
    // The site's icon font, cut to its icons (tools/icons/icon-list.json, in
    // order) and axes; tools/icons/icons.spec.ts checks it is the site's.
    var icons =
      'https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20..48,300..500,0..1,0&icon_names=accessibility,account_tree,add,ads_click,analytics,api,archive,arrow_back,arrow_downward,arrow_drop_down,arrow_forward,arrow_upward,arrows_input,auto_awesome,badge,biotech,block,book,bubble_chart,build,center_focus_strong,check,check_box,check_box_outline_blank,check_circle,chevron_left,chevron_right,clear,close,close_fullscreen,cloud_download,cloud_upload,code,code_blocks,compare,computer,contacts,content_copy,content_paste,conversion_path,coronavirus,create,data_object,data_table,database,delete,delete_outline,description,dns,docs,done,download,edit_calendar,edit_note,email,error,error_outline,event,expand_less,expand_more,explore,fast_forward,fast_rewind,feedback,file_download,filter_alt,filter_list,fingerprint,first_page,flag,flag_check,folder,format_quote,gavel,genetics,grain,graph_2,groups,handshake,help,help_outline,hide_image,home,hub,image,image_not_supported,info,install_desktop,interests,keyboard_arrow_down,keyboard_arrow_left,keyboard_arrow_right,keyboard_arrow_up,keyboard_double_arrow_down,keyboard_double_arrow_up,language,laptop,last_page,library_books,lightbulb,link,list,list_alt,local_hospital,lock,lock_open_right,mail,medication,menu,menu_book,microbiology,more_vert,neurology,newspaper,open_in_full,open_in_new,pause,payments,perm_data_setting,picture_as_pdf,play_arrow,policy,push_pin,query_stats,remove,restart_alt,resume,rocket_launch,scatter_plot,schedule,schema,school,science,search,search_off,settings,share,skip_next,skip_previous,slow_motion_video,smart_display,smart_toy,snowing,space_dashboard,speed,step_into,stethoscope,stop,storage,straighten,swap_horiz,swap_vert,table,table_view,touch_app,trending_up,unfold_less,unfold_more,update,verified,vertical_align_bottom,vertical_align_top,visibility,warning';
    // A page with the whole Material Symbols Rounded of its own keeps it: ours,
    // cut to our icons and added after it, would win the family and draw the
    // page's other icons as words. The whole font has our icons too. Read as
    // this runs: a font the page adds later comes after ours, and wins anyway.
    if (!pageHasWholeIconFont()) fonts.push(icons);
    for (var i = 0; i < fonts.length; i++) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = fonts[i];
      // The diagram reads its faces once these have loaded (diagram-fonts.ts).
      link.setAttribute('data-reactome-diagram-font', '');
      document.head.appendChild(link);
    }

    var module = document.createElement('script');
    module.type = 'module';
    module.crossOrigin = 'anonymous';
    module.setAttribute('data-reactome-diagram', '');
    module.src = base + 'main.js';
    document.head.appendChild(module);
  })();

  /**
   * Whether the page already has the whole Material Symbols Rounded, not a cut
   * of it: a stylesheet link asking for the family without icon_names, or,
   * with no cut asked for, a face of the family already declared (a font the
   * page hosts itself). Whatever its axes: a font of fixed axes draws our icons
   * in them, outlined if its FILL is 0, which is the page's choice, where
   * adding ours would break the page's own icons.
   */
  function pageHasWholeIconFont() {
    var family = 'Material Symbols Rounded';
    var whole = false;
    var cut = false;
    // A stylesheet, or one preloaded to become one (rel=preload as=style).
    var links = document.querySelectorAll('link[href]');
    for (var i = 0; i < links.length; i++) {
      var rel = ' ' + (links[i].rel || '').toLowerCase() + ' ';
      var sheet =
        rel.indexOf(' stylesheet ') >= 0 ||
        (rel.indexOf(' preload ') >= 0 && links[i].getAttribute('as') === 'style');
      if (!sheet) continue;
      try {
        var url = new URL(links[i].href, document.baseURI);
        // icon_names or text: a cut of the font, not the whole of it.
        var part = url.searchParams.has('icon_names') || url.searchParams.has('text');
        // Google Fonts' first API listed families in one parameter, with |.
        var families = url.searchParams.getAll('family').join('|').split('|');
        for (var j = 0; j < families.length; j++) {
          if (families[j].split(':')[0] !== family) continue;
          if (part) cut = true;
          else whole = true;
        }
      } catch (e) {
        // An address or a URL this browser cannot read: not the font.
      }
    }
    if (whole || cut || !document.fonts) return whole;
    var declared = false;
    document.fonts.forEach(function (face) {
      if (face.family.replace(/^["']|["']$/g, '') === family) declared = true;
    });
    return declared;
  }

  /**
   * window.Reactome.Diagram: create() and the old widget's methods and handlers,
   * over a <reactome-diagram>. Kept apart from the loading above so that a
   * second copy of this script, which loads nothing, still finds it defined.
   */
  function defineLegacyWidget() {
    var Reactome = (window.Reactome = window.Reactome || {});
    if (Reactome.Diagram) return;

    function px(value) {
      return typeof value === 'number' ? value + 'px' : value;
    }

    /** The old widget's object for an entity, from the element's event detail. */
    function entity(detail) {
      return detail && detail.id
        ? { stId: detail.id, displayName: detail.name, schemaClass: detail.schemaClass }
        : null;
    }

    function create(options) {
      options = options || {};
      var holder = document.getElementById(options.placeHolder);
      if (!holder) {
        throw new Error(
          'Reactome.Diagram.create: no element with id "' + options.placeHolder + '"'
        );
      }
      // options.proxyPrefix is accepted and ignored: Reactome's services allow
      // cross-origin reads, so no proxy is needed any more.
      var diagram = document.createElement('reactome-diagram');
      if (options.width) diagram.style.width = px(options.width);
      if (options.height) diagram.style.height = px(options.height);
      holder.appendChild(diagram);

      var unsupported = !window.customElements;

      // Calls made before the element is defined wait for it, and are applied in
      // the order made: applying the attribute ones at once would let them
      // overtake a queued method -- a flag set after a reset, reset after it.
      var ready = false;
      var queue = [];
      function call(apply) {
        if (ready) apply();
        else queue.push(apply);
      }
      if (!unsupported) {
        window.customElements.whenDefined('reactome-diagram').then(function () {
          ready = true;
          while (queue.length) queue.shift()();
        });
      }

      function set(name, value) {
        return function () {
          diagram.setAttribute(name, value);
        };
      }
      function method(name, argument) {
        return function () {
          if (argument === undefined) diagram[name]();
          else diagram[name](argument);
        };
      }
      function on(type, adapt) {
        return function (handler) {
          diagram.addEventListener(type, function (event) {
            var args = adapt(event.detail);
            if (args) handler.apply(null, args);
          });
        };
      }

      return {
        loadDiagram: function (stId) {
          call(set('pathway', stId));
        },
        selectItem: function (stId) {
          call(set('select', stId));
        },
        resetSelection: function () {
          call(method('resetSelection'));
        },
        flagItems: function (term) {
          call(set('flag', term));
        },
        resetFlaggedItems: function () {
          call(method('resetFlag'));
        },
        highlightItem: function (stId) {
          call(method('highlight', stId));
        },
        resetHighlight: function () {
          call(method('resetHighlight'));
        },
        setAnalysisToken: function (token, resultFilter) {
          var resource =
            (typeof resultFilter === 'string'
              ? resultFilter
              : resultFilter && resultFilter.resource) || 'TOTAL';
          // The resource first, so the overlay is asked for once, filtered.
          call(set('analysis-resource', resource));
          call(set('analysis-token', token));
        },
        resetAnalysis: function () {
          call(method('resetAnalysis'));
        },
        resize: function (width, height) {
          diagram.style.width = px(width);
          diagram.style.height = px(height);
        },
        onDiagramLoaded: on('diagramloaded', function (detail) {
          return [detail.pathway];
        }),
        onObjectSelected: on('entityselected', function (detail) {
          return [entity(detail)];
        }),
        onObjectHovered: on('entityhovered', function (detail) {
          return [entity(detail)];
        }),
        onFlagsReset: on('flagcleared', function () {
          return [];
        }),
        onAnalysisReset: on('analysiscleared', function () {
          return [];
        }),
        onCanvasNotSupported: function (handler) {
          // No custom elements, no diagram: said once, as the old widget said
          // there was no canvas, rather than create() throwing.
          if (unsupported) return void setTimeout(handler, 0);
          on('diagramerror', function (detail) {
            return detail && detail.reason === 'unsupported' ? [] : null;
          })(handler);
        },
      };
    }

    Reactome.Diagram = { create: create };

    // The old widget's documented start: the page defines onReactomeDiagramReady,
    // and the widget calls it once its code is ready -- in practice once the page
    // has parsed, so the placeholder it names exists.
    function ready() {
      if (typeof window.onReactomeDiagramReady === 'function') window.onReactomeDiagramReady();
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', ready);
    } else {
      setTimeout(ready, 0);
    }
  }
})();

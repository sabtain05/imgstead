import type {
  BindImageOptions,
  ImageController,
  ImageSnapshot,
  StyleRecord,
} from "./types.js";

function applyStyles(element: HTMLElement, styles: StyleRecord): void {
  const styleTarget = element.style as unknown as Record<string, string>;
  for (const [key, value] of Object.entries(styles)) {
    styleTarget[key] = String(value);
  }
}

export function bindImageElement(
  controller: ImageController,
  imgElement: HTMLImageElement,
  options: BindImageOptions = {}
): () => void {
  let observer: IntersectionObserver | null = null;
  let triggered = false;

  const render = (snapshot: ImageSnapshot): void => {
    if (options.container) {
      applyStyles(options.container, snapshot.containerStyle);
      options.container.setAttribute("data-imgstead-status", snapshot.status);
    }

    if (options.placeholderElement) {
      applyStyles(options.placeholderElement, snapshot.placeholderStyle);
      options.placeholderElement.setAttribute(
        "aria-hidden",
        snapshot.isPlaceholderVisible ? "false" : "true"
      );
    }

    applyStyles(imgElement, snapshot.imageStyle);
    imgElement.setAttribute("data-imgstead-status", snapshot.status);
    imgElement.decoding = snapshot.imgProps.decoding;

    if (snapshot.activeSrc) {
      if (imgElement.getAttribute("src") !== snapshot.activeSrc) {
        imgElement.setAttribute("src", snapshot.activeSrc);
      }
      if (snapshot.activeSrcSet) {
        imgElement.setAttribute("srcset", snapshot.activeSrcSet);
      } else {
        imgElement.removeAttribute("srcset");
      }
      if (snapshot.activeSizes) {
        imgElement.setAttribute("sizes", snapshot.activeSizes);
      } else {
        imgElement.removeAttribute("sizes");
      }
    }
  };

  render(controller.getSnapshot());
  const unsubscribe = controller.subscribe(render);

  const triggerLoad = (): void => {
    if (triggered) {
      return;
    }
    triggered = true;
    void controller.load();
  };

  if (options.lazy && typeof IntersectionObserver !== "undefined") {
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            triggerLoad();
            observer?.disconnect();
            observer = null;
            break;
          }
        }
      },
      {
        root: options.root ?? null,
        rootMargin: options.rootMargin ?? "200px",
        threshold: options.threshold ?? 0.01,
      }
    );
    observer.observe(options.container ?? imgElement);
  } else {
    triggerLoad();
  }

  return () => {
    unsubscribe();
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (options.autoDestroy) {
      controller.destroy();
    }
  };
}

#import <Cocoa/Cocoa.h>
#import <CoreFoundation/CoreFoundation.h>
#import <IOKit/pwr_mgt/IOPMLib.h>
#import <OpenGL/OpenGL.h>
#import <OpenGL/gl3.h>
#import <QuartzCore/QuartzCore.h>
#include <stdint.h>
#include <stdatomic.h>

// Stable libmpv render API ABI definitions (mpv >= 0.28)
typedef struct mpv_handle mpv_handle;
typedef struct mpv_render_context mpv_render_context;
typedef void (*mpv_render_update_fn)(void *cb_ctx);

typedef struct mpv_render_param {
    int type;
    void *data;
} mpv_render_param;

typedef struct mpv_opengl_init_params {
    void *(*get_proc_address)(void *ctx, const char *name);
    void *get_proc_address_ctx;
} mpv_opengl_init_params;

typedef struct mpv_opengl_fbo {
    int fbo;
    int w;
    int h;
    int internal_format;
} mpv_opengl_fbo;

enum {
    WP_MPV_RENDER_PARAM_INVALID = 0,
    WP_MPV_RENDER_PARAM_API_TYPE = 1,
    WP_MPV_RENDER_PARAM_OPENGL_INIT_PARAMS = 2,
    WP_MPV_RENDER_PARAM_OPENGL_FBO = 3,
    WP_MPV_RENDER_PARAM_FLIP_Y = 4,
    WP_MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME = 12,
};

typedef int (*fn_render_context_create)(mpv_render_context **res, mpv_handle *mpv, mpv_render_param *params);
typedef void (*fn_render_context_set_update_callback)(mpv_render_context *ctx, mpv_render_update_fn callback, void *callback_ctx);
typedef uint64_t (*fn_render_context_update)(mpv_render_context *ctx);
typedef int (*fn_render_context_render)(mpv_render_context *ctx, mpv_render_param *params);
typedef void (*fn_render_context_report_swap)(mpv_render_context *ctx);
typedef void (*fn_render_context_free)(mpv_render_context *ctx);

typedef struct WpMpvRenderFns {
    fn_render_context_create create;
    fn_render_context_set_update_callback set_update_callback;
    fn_render_context_update update;
    fn_render_context_render render;
    fn_render_context_report_swap report_swap;
    fn_render_context_free free_ctx;
} WpMpvRenderFns;

static void *wp_gl_get_proc_address(void *ctx, const char *name) {
    (void)ctx;
    CFBundleRef bundle = CFBundleGetBundleWithIdentifier(CFSTR("com.apple.opengl"));
    if (!bundle) return NULL;
    CFStringRef symbol = CFStringCreateWithCString(kCFAllocatorDefault, name, kCFStringEncodingASCII);
    if (!symbol) return NULL;
    void *addr = CFBundleGetFunctionPointerForName(bundle, symbol);
    CFRelease(symbol);
    return addr;
}

@interface WeakMpvLayer : CAOpenGLLayer {
    mpv_handle *_mpv;
    mpv_render_context *_renderCtx;
    WpMpvRenderFns _fns;
    BOOL _hasMpv;
    CGLContextObj _cglCtx;
    NSLock *_lock;
    atomic_bool _redrawScheduled;
}
- (void)attachMpv:(mpv_handle *)mpv fns:(WpMpvRenderFns)fns;
- (void)detachMpv;
- (void)scheduleRedraw;
@end

static void wp_on_mpv_update(void *cb_ctx) {
    WeakMpvLayer *layer = (__bridge WeakMpvLayer *)cb_ctx;
    [layer scheduleRedraw];
}

@implementation WeakMpvLayer

- (instancetype)init {
    self = [super init];
    if (self) {
        _lock = [[NSLock alloc] init];
        _mpv = NULL;
        _renderCtx = NULL;
        _hasMpv = NO;
        _cglCtx = NULL;
        atomic_store(&_redrawScheduled, false);
        self.asynchronous = NO;
        self.opaque = YES;
        self.backgroundColor = CGColorGetConstantColor(kCGColorBlack);
        self.needsDisplayOnBoundsChange = YES;
    }
    return self;
}

- (void)attachMpv:(mpv_handle *)mpv fns:(WpMpvRenderFns)fns {
    [_lock lock];
    _mpv = mpv;
    _fns = fns;
    _hasMpv = (mpv != NULL && fns.create != NULL);
    [_lock unlock];
    dispatch_async(dispatch_get_main_queue(), ^{
        [self setNeedsDisplay];
    });
}

- (void)detachMpv {
    [_lock lock];
    mpv_render_context *ctx = _renderCtx;
    _renderCtx = NULL;
    _mpv = NULL;
    _hasMpv = NO;
    CGLContextObj cgl = _cglCtx;
    WpMpvRenderFns fns = _fns;
    [_lock unlock];

    if (ctx && fns.set_update_callback) {
        fns.set_update_callback(ctx, NULL, NULL);
    }
    if (ctx && fns.free_ctx) {
        if (cgl) {
            CGLLockContext(cgl);
            CGLSetCurrentContext(cgl);
            fns.free_ctx(ctx);
            CGLSetCurrentContext(NULL);
            CGLUnlockContext(cgl);
        } else {
            fns.free_ctx(ctx);
        }
    }
}

- (void)scheduleRedraw {
    bool expected = false;
    if (!atomic_compare_exchange_strong(&_redrawScheduled, &expected, true)) {
        return;
    }
    dispatch_async(dispatch_get_main_queue(), ^{
        atomic_store(&self->_redrawScheduled, false);
        [self setNeedsDisplay];
    });
}

- (CGLPixelFormatObj)copyCGLPixelFormatForDisplayMask:(uint32_t)mask {
    CGLPixelFormatAttribute attrs[] = {
        kCGLPFAOpenGLProfile, (CGLPixelFormatAttribute)kCGLOGLPVersion_3_2_Core,
        kCGLPFADisplayMask, (CGLPixelFormatAttribute)mask,
        kCGLPFAAccelerated,
        kCGLPFADoubleBuffer,
        kCGLPFAColorSize, (CGLPixelFormatAttribute)24,
        kCGLPFAAlphaSize, (CGLPixelFormatAttribute)8,
        kCGLPFAAllowOfflineRenderers,
        (CGLPixelFormatAttribute)0
    };
    CGLPixelFormatObj pix = NULL;
    GLint npix = 0;
    CGLError err = CGLChoosePixelFormat(attrs, &pix, &npix);
    if (err != kCGLNoError || !pix) {
        CGLPixelFormatAttribute fallback[] = {
            kCGLPFAOpenGLProfile, (CGLPixelFormatAttribute)kCGLOGLPVersion_3_2_Core,
            kCGLPFADoubleBuffer,
            kCGLPFAColorSize, (CGLPixelFormatAttribute)24,
            (CGLPixelFormatAttribute)0
        };
        CGLChoosePixelFormat(fallback, &pix, &npix);
    }
    return pix;
}

- (CGLContextObj)copyCGLContextForPixelFormat:(CGLPixelFormatObj)pf {
    CGLContextObj ctx = [super copyCGLContextForPixelFormat:pf];
    if (ctx) {
        GLint swap = 1;
        CGLSetParameter(ctx, kCGLCPSwapInterval, &swap);
        _cglCtx = ctx;
    }
    return ctx;
}

- (void)releaseCGLContext:(CGLContextObj)ctx {
    [self detachMpv];
    if (_cglCtx == ctx) {
        _cglCtx = NULL;
    }
    [super releaseCGLContext:ctx];
}

- (BOOL)canDrawInCGLContext:(CGLContextObj)ctx
                pixelFormat:(CGLPixelFormatObj)pf
               forLayerTime:(CFTimeInterval)t
                displayTime:(const CVTimeStamp *)ts {
    (void)ctx; (void)pf; (void)t; (void)ts;
    return YES;
}

- (void)drawInCGLContext:(CGLContextObj)ctx
             pixelFormat:(CGLPixelFormatObj)pf
            forLayerTime:(CFTimeInterval)t
             displayTime:(const CVTimeStamp *)ts {
    (void)pf; (void)t; (void)ts;
    CGLLockContext(ctx);
    CGLSetCurrentContext(ctx);

    [_lock lock];
    if (!_renderCtx && _hasMpv && _mpv && _fns.create) {
        mpv_opengl_init_params glInit = {
            .get_proc_address = wp_gl_get_proc_address,
            .get_proc_address_ctx = NULL,
        };
        mpv_render_param params[] = {
            { WP_MPV_RENDER_PARAM_API_TYPE, (void *)"opengl" },
            { WP_MPV_RENDER_PARAM_OPENGL_INIT_PARAMS, &glInit },
            { WP_MPV_RENDER_PARAM_INVALID, NULL },
        };
        if (_fns.create(&_renderCtx, _mpv, params) >= 0 && _renderCtx) {
            if (_fns.set_update_callback) {
                _fns.set_update_callback(_renderCtx, wp_on_mpv_update, (__bridge void *)self);
            }
        }
    }
    mpv_render_context *renderCtx = _renderCtx;
    WpMpvRenderFns fns = _fns;
    [_lock unlock];

    if (renderCtx && fns.render) {
        if (fns.update) {
            fns.update(renderCtx);
        }
        GLint fbo = 0;
        glGetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &fbo);
        CGFloat scale = self.contentsScale > 0 ? self.contentsScale : 1.0;
        int w = (int)(self.bounds.size.width * scale);
        int h = (int)(self.bounds.size.height * scale);
        if (w > 0 && h > 0) {
            mpv_opengl_fbo mpvFbo = {
                .fbo = fbo,
                .w = w,
                .h = h,
                .internal_format = 0,
            };
            int flipY = 1;
            int blockTarget = 0;
            mpv_render_param rparams[] = {
                { WP_MPV_RENDER_PARAM_OPENGL_FBO, &mpvFbo },
                { WP_MPV_RENDER_PARAM_FLIP_Y, &flipY },
                { WP_MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME, &blockTarget },
                { WP_MPV_RENDER_PARAM_INVALID, NULL },
            };
            fns.render(renderCtx, rparams);
            if (fns.report_swap) {
                fns.report_swap(renderCtx);
            }
        }
    } else {
        glClearColor(0.0f, 0.0f, 0.0f, 1.0f);
        glClear(GL_COLOR_BUFFER_BIT);
    }

    glFlush();
    CGLUnlockContext(ctx);
}

@end

@interface WeakMpvView : NSView
@property (nonatomic, strong) WeakMpvLayer *mpvLayer;
@end

@implementation WeakMpvView

- (instancetype)initWithFrame:(NSRect)frameRect {
    self = [super initWithFrame:frameRect];
    if (self) {
        self.wantsLayer = YES;
        self.layerContentsRedrawPolicy = NSViewLayerContentsRedrawDuringViewResize;
    }
    return self;
}

- (CALayer *)makeBackingLayer {
    if (!self.mpvLayer) {
        self.mpvLayer = [[WeakMpvLayer alloc] init];
    }
    return self.mpvLayer;
}

- (void)viewDidChangeBackingProperties {
    [super viewDidChangeBackingProperties];
    CGFloat scale = self.window ? self.window.backingScaleFactor : 2.0;
    if (self.mpvLayer) {
        self.mpvLayer.contentsScale = scale;
        [self.mpvLayer setNeedsDisplay];
    }
}

- (void)setFrameSize:(NSSize)newSize {
    [super setFrameSize:newSize];
    if (self.mpvLayer) {
        self.mpvLayer.frame = self.bounds;
        [self.mpvLayer setNeedsDisplay];
    }
}

- (BOOL)isOpaque {
    return YES;
}

- (NSView *)hitTest:(NSPoint)point {
    (void)point;
    // Let the transparent WKWebView above receive all mouse & drag events.
    return nil;
}

@end

// ---------- C FFI exported to Rust ----------

static void wp_configure_transparent_webviews(NSView *root) {
    for (NSView *sub in root.subviews) {
        NSString *cls = NSStringFromClass([sub class]);
        if ([cls containsString:@"WKWebView"] || [cls containsString:@"WryWebView"]) {
            @try {
                [sub setValue:@NO forKey:@"drawsBackground"];
            } @catch (NSException *e) {
                (void)e;
            }
        }
        wp_configure_transparent_webviews(sub);
    }
}

void *wp_macos_attach_view(void *ns_window_ptr) {
    if (!ns_window_ptr) return NULL;
    NSWindow *window = (__bridge NSWindow *)ns_window_ptr;
    [window setOpaque:NO];
    [window setBackgroundColor:[NSColor clearColor]];

    NSView *content = [window contentView];
    if (!content) return NULL;
    content.wantsLayer = YES;
    wp_configure_transparent_webviews(content);

    WeakMpvView *view = [[WeakMpvView alloc] initWithFrame:content.bounds];
    view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    CGFloat scale = window.backingScaleFactor > 0 ? window.backingScaleFactor : 2.0;
    if (view.mpvLayer) {
        view.mpvLayer.contentsScale = scale;
    }
    view.hidden = YES;

    [content addSubview:view positioned:NSWindowBelow relativeTo:nil];
    return (__bridge_retained void *)view;
}

void *wp_macos_attach_slot_view(void *ns_window_ptr) {
    if (!ns_window_ptr) return NULL;
    __block WeakMpvView *created = nil;
    void (^work)(void) = ^{
        NSWindow *window = (__bridge NSWindow *)ns_window_ptr;
        [window setOpaque:NO];
        [window setBackgroundColor:[NSColor clearColor]];
        NSView *content = [window contentView];
        if (!content) return;
        content.wantsLayer = YES;
        wp_configure_transparent_webviews(content);

        WeakMpvView *view = [[WeakMpvView alloc] initWithFrame:NSMakeRect(0, 0, 10, 10)];
        view.autoresizingMask = NSViewNotSizable;
        CGFloat scale = window.backingScaleFactor > 0 ? window.backingScaleFactor : 2.0;
        if (view.mpvLayer) {
            view.mpvLayer.contentsScale = scale;
        }
        view.hidden = YES;
        [content addSubview:view positioned:NSWindowBelow relativeTo:nil];
        created = view;
    };
    if ([NSThread isMainThread]) {
        work();
    } else {
        dispatch_sync(dispatch_get_main_queue(), work);
    }
    return created ? (__bridge_retained void *)created : NULL;
}

void wp_macos_set_view_frame(void *view_handle, double x, double y, double w, double h) {
    if (!view_handle) return;
    WeakMpvView *view = (__bridge WeakMpvView *)view_handle;
    dispatch_async(dispatch_get_main_queue(), ^{
        NSView *superview = view.superview;
        if (!superview) return;
        CGFloat sh = superview.bounds.size.height;
        CGFloat nsY = superview.isFlipped ? y : (sh - y - h);
        NSRect frame = NSMakeRect(x, nsY, MAX(1.0, w), MAX(1.0, h));
        view.frame = frame;
        if (view.window && view.mpvLayer) {
            view.mpvLayer.contentsScale = view.window.backingScaleFactor;
            view.mpvLayer.frame = view.bounds;
            [view.mpvLayer setNeedsDisplay];
        }
    });
}

void wp_macos_init_render(void *view_handle, void *mpv_handle_ptr, const WpMpvRenderFns *fns) {
    if (!view_handle || !mpv_handle_ptr || !fns) return;
    WeakMpvView *view = (__bridge WeakMpvView *)view_handle;
    WpMpvRenderFns copy = *fns;
    dispatch_async(dispatch_get_main_queue(), ^{
        if (!view.mpvLayer) {
            [view makeBackingLayer];
        }
        [view.mpvLayer attachMpv:(mpv_handle *)mpv_handle_ptr fns:copy];
    });
}

void wp_macos_set_visible(void *view_handle, int visible) {
    if (!view_handle) return;
    WeakMpvView *view = (__bridge WeakMpvView *)view_handle;
    dispatch_async(dispatch_get_main_queue(), ^{
        view.hidden = (visible == 0);
        if (visible != 0 && view.window) {
            if (view.autoresizingMask != NSViewNotSizable && view.superview) {
                view.frame = view.superview.bounds;
            }
            if (view.mpvLayer) {
                view.mpvLayer.contentsScale = view.window.backingScaleFactor;
                [view.mpvLayer setNeedsDisplay];
            }
        }
    });
}

void wp_macos_destroy_render(void *view_handle) {
    if (!view_handle) return;
    WeakMpvView *view = (__bridge WeakMpvView *)view_handle;
    if (view.mpvLayer) {
        [view.mpvLayer detachMpv];
    }
}

void wp_macos_release_view(void *view_handle) {
    if (!view_handle) return;
    WeakMpvView *view = (__bridge_transfer WeakMpvView *)view_handle;
    if (view.mpvLayer) {
        [view.mpvLayer detachMpv];
    }
    dispatch_async(dispatch_get_main_queue(), ^{
        [view removeFromSuperview];
    });
}

// ---------- Display Sleep Prevention (#1) ----------

static IOPMAssertionID wp_sleep_assertion = 0;
static BOOL wp_sleep_locked = NO;

void wp_macos_set_sleep_prevented(int prevent) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (prevent != 0) {
            if (!wp_sleep_locked) {
                IOReturn res = IOPMAssertionCreateWithName(
                    kIOPMAssertionTypeNoDisplaySleep,
                    kIOPMAssertionLevelOn,
                    CFSTR("weakPlayer is playing video"),
                    &wp_sleep_assertion
                );
                if (res == kIOReturnSuccess) {
                    wp_sleep_locked = YES;
                }
            }
        } else {
            if (wp_sleep_locked) {
                IOPMAssertionRelease(wp_sleep_assertion);
                wp_sleep_assertion = 0;
                wp_sleep_locked = NO;
            }
        }
    });
}

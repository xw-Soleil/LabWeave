#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Carbon/Carbon.h>
#import <ImageIO/ImageIO.h>
#import <Vision/Vision.h>
#include <string.h>
#include <unistd.h>

// Register only this combination. A keyboard event tap would need input monitoring permission.
static const EventHotKeyID flashKey = {0x4c57464c, 1};
static EventHotKeyRef registration;
static void (*pressed)(void);

static OSStatus handleKey(EventHandlerCallRef next, EventRef event, void *context) {
    (void)next;
    (void)context;
    EventHotKeyID key;
    if (GetEventParameter(event, kEventParamDirectObject, typeEventHotKeyID, NULL,
                          sizeof(key), NULL, &key) != noErr ||
        key.signature != flashKey.signature || key.id != flashKey.id)
        return eventNotHandledErr;
    pressed();
    return noErr;
}

int lw_flash_install(void (*handler)(void)) {
    if (registration) return 1;
    const EventTypeSpec spec = {kEventClassKeyboard, kEventHotKeyPressed};
    EventHandlerRef listener = NULL;
    EventTargetRef target = GetApplicationEventTarget();
    if (InstallEventHandler(target, handleKey, 1, &spec, NULL, &listener) != noErr) return 0;
    pressed = handler;
    if (RegisterEventHotKey(kVK_ANSI_A, controlKey | shiftKey, flashKey,
                            target, 0, &registration) != noErr) {
        RemoveEventHandler(listener);
        registration = NULL;
        return 0;
    }
    return 1;
}

int lw_flash_screen_access(void) {
    return CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess();
}

int lw_flash_control_down(void) {
    return (CGEventSourceFlagsState(kCGEventSourceStateCombinedSessionState) &
            kCGEventFlagMaskControl) != 0;
}

static id attribute(AXUIElementRef element, CFStringRef name) {
    CFTypeRef value = NULL;
    AXUIElementSetMessagingTimeout(element, 0.15f);
    if (AXUIElementCopyAttributeValue(element, name, &value) != kAXErrorSuccess) return nil;
    return CFBridgingRelease(value);
}

static NSString *address(id value) {
    if ([value isKindOfClass:NSURL.class]) return [value absoluteString];
    return [value isKindOfClass:NSString.class] ? value : nil;
}

// Only the outermost web area enclosing the selection may supply a URL. Ignore
// links, input fields, embedded players and unrelated tabs in the same process.
static NSString *document(pid_t pid, CGPoint point) {
    if (!AXIsProcessTrusted()) return nil;
    __attribute__((objc_precise_lifetime)) id app = CFBridgingRelease(AXUIElementCreateApplication(pid));
    if (!app) return nil;
    AXUIElementRef application = (__bridge AXUIElementRef)app;
    __attribute__((objc_precise_lifetime)) id window = attribute(application, kAXFocusedWindowAttribute);
    if (!window || CFGetTypeID((__bridge CFTypeRef)window) != AXUIElementGetTypeID()) return nil;
    AXUIElementRef focused = (__bridge AXUIElementRef)window;
    NSString *location = address(attribute(focused, kAXDocumentAttribute));
    if (!location.length) location = address(attribute(focused, kAXURLAttribute));
    if (location.length) return location;

    AXUIElementRef hit = NULL;
    if (AXUIElementCopyElementAtPosition(application, point.x, point.y, &hit) != kAXErrorSuccess)
        return nil;
    __attribute__((objc_precise_lifetime)) id current = CFBridgingRelease(hit);
    CFAbsoluteTime deadline = CFAbsoluteTimeGetCurrent() + 0.6;
    for (int i = 0; i < 40 && current && CFAbsoluteTimeGetCurrent() < deadline; ++i) {
        if (CFGetTypeID((__bridge CFTypeRef)current) != AXUIElementGetTypeID()) break;
        AXUIElementRef element = (__bridge AXUIElementRef)current;
        if (CFEqual(element, focused)) return location;
        if ([attribute(element, kAXRoleAttribute) isEqual:@"AXWebArea"])
            location = address(attribute(element, kAXURLAttribute));
        current = attribute(element, kAXParentAttribute);
    }
    return nil;
}

// Quartz and AX both use screen points with the origin at the main display's upper left.
char *lw_flash_window(int selected) {
    @autoreleasepool {
        @try {
            NSRunningApplication *app = NSWorkspace.sharedWorkspace.frontmostApplication;
            pid_t pid = app.processIdentifier;
            if (pid <= 0 || pid == getpid()) return NULL;
            CGPoint point = CGPointZero;
            if (selected) {
                CGEventRef event = CGEventCreate(NULL);
                if (!event) return NULL;
                point = CGEventGetLocation(event);
                CFRelease(event);
            }
            NSArray *windows = CFBridgingRelease(CGWindowListCopyWindowInfo(
                kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID));
            for (NSDictionary *row in windows) {
                if ([row[(__bridge id)kCGWindowLayer] intValue] != 0 ||
                    [row[(__bridge id)kCGWindowAlpha] doubleValue] <= 0) continue;
                if (selected) {
                    CGRect bounds;
                    CFDictionaryRef rect = (__bridge CFDictionaryRef)row[(__bridge id)kCGWindowBounds];
                    if (!rect || !CGRectMakeWithDictionaryRepresentation(rect, &bounds) ||
                        !CGRectContainsPoint(bounds, point)) continue;
                }
                if ([row[(__bridge id)kCGWindowOwnerPID] intValue] != pid) {
                    if (selected) return NULL;
                    continue;
                }
                NSString *title = row[(__bridge id)kCGWindowName] ?: @"";
                NSString *reference = selected ? document(pid, point) : nil;
                NSDictionary *result = @{
                    @"pid": @(pid), @"window": row[(__bridge id)kCGWindowNumber],
                    @"bundle": app.bundleIdentifier ?: @"", @"title": title,
                    @"reference": reference.length <= 8192 ? (reference ?: @"") : @""
                };
                NSData *json = [NSJSONSerialization dataWithJSONObject:result options:0 error:NULL];
                NSString *text = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
                return text.UTF8String ? strdup(text.UTF8String) : NULL;
            }
        } @catch (NSException *error) {
            // A disappearing or inaccessible source window must not lose the capture.
            return NULL;
        }
        return NULL;
    }
}

char *lw_flash_recognize(const uint8_t *bytes, size_t length) {
    @autoreleasepool {
        @try {
            NSData *data = [NSData dataWithBytes:bytes length:length];
            CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
            if (!source) return NULL;
            NSDictionary *info = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, 0, NULL));
            CFRelease(source);
            uint64_t width = [info[(__bridge id)kCGImagePropertyPixelWidth] unsignedLongLongValue];
            uint64_t height = [info[(__bridge id)kCGImagePropertyPixelHeight] unsignedLongLongValue];
            if (!width || !height || width > 25000000 / height) return NULL;

            VNRecognizeTextRequest *request = [[VNRecognizeTextRequest alloc] init];
            request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
            NSArray *supported;
            // Rust links the final executable without Clang's version-check runtime.
            // Probe the Vision request itself so the same binary works back to macOS 11.
            if ([request respondsToSelector:@selector(supportedRecognitionLanguagesAndReturnError:)]) {
                supported = [request supportedRecognitionLanguagesAndReturnError:NULL];
            } else {
                supported = [VNRecognizeTextRequest
                    supportedRecognitionLanguagesForTextRecognitionLevel:request.recognitionLevel
                    revision:request.revision error:NULL];
            }
            NSMutableArray *languages = [NSMutableArray array];
            for (NSString *language in @[@"zh-Hans", @"zh-Hant", @"en-US"]) {
                if ([supported containsObject:language]) [languages addObject:language];
            }
            if (languages.count) request.recognitionLanguages = languages;
            VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithData:data options:@{}];
            if (![handler performRequests:@[request] error:NULL]) {
                // Virtual desktops and older machines may have no usable GPU.
                request.usesCPUOnly = YES;
                if (![handler performRequests:@[request] error:NULL]) return NULL;
            }
            NSMutableArray *lines = [NSMutableArray array];
            for (VNRecognizedTextObservation *observation in request.results) {
                VNRecognizedText *best = [observation topCandidates:1].firstObject;
                if (best.string.length) [lines addObject:best.string];
            }
            NSString *text = [lines componentsJoinedByString:@"\n"];
            return text.UTF8String ? strdup(text.UTF8String) : NULL;
        } @catch (NSException *error) {
            return NULL;
        }
    }
}

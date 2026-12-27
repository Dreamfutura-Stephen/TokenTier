#import <AppKit/AppKit.h>

// Keep the picker alive until the user chooses a service or dismisses it.
static NSSharingServicePicker *activePicker;

@interface TTPosterPickerDelegate : NSObject <NSSharingServicePickerDelegate>
@end

@implementation TTPosterPickerDelegate
- (void)sharingServicePicker:(NSSharingServicePicker *)picker
     didChooseSharingService:(NSSharingService *)service {
    if (picker == activePicker) activePicker = nil;
}
@end

bool tt_share_usage_poster(NSView *view, const unsigned char *bytes, size_t length) {
    if (!NSThread.isMainThread || !view.window.isVisible || activePicker) return false;
    @try {
        NSData *data = [NSData dataWithBytes:bytes length:length];
        NSImage *image = [[NSImage alloc] initWithData:data];
        if (!image.isValid) return false;

        NSPoint point = [view convertPoint:view.window.mouseLocationOutsideOfEventStream fromView:nil];
        if (!NSPointInRect(point, view.bounds)) {
            point = NSMakePoint(NSMidX(view.bounds), NSMidY(view.bounds));
        }
        static TTPosterPickerDelegate *delegate;
        if (!delegate) delegate = [TTPosterPickerDelegate new];
        activePicker = [[NSSharingServicePicker alloc] initWithItems:@[image]];
        if (!activePicker) return false;
        activePicker.delegate = delegate;
        [activePicker showRelativeToRect:NSMakeRect(point.x, point.y, 1, 1)
                                  ofView:view preferredEdge:NSMinYEdge];
        return true;
    } @catch (NSException *exception) {
        activePicker = nil;
        return false;
    }
}

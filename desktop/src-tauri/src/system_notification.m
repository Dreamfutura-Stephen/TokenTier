#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>

// Called on a blocking worker, never the UI thread. ARC keeps captured values
// alive even if the user takes longer to respond than the IPC timeout.
enum { Undecided = 0, Allowed = 1, Denied = 2, Unavailable = 3 };

int tt_notification(bool request, const char *title, const char *body) {
    @autoreleasepool {
        // An unbundled development binary cannot create a notification center.
        if (!NSBundle.mainBundle.bundleIdentifier.length) return Unavailable;
        if (@available(macOS 10.14, *)) {
            UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
            NSString *heading = title ? [NSString stringWithUTF8String:title] : nil;
            NSString *message = body ? [NSString stringWithUTF8String:body] : nil;
            dispatch_semaphore_t semaphore = dispatch_semaphore_create(0);
            __block int result = Unavailable;
            void (^finish)(int) = ^(int status) {
                result = status;
                dispatch_semaphore_signal(semaphore);
            };
            [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
                if (settings.authorizationStatus == UNAuthorizationStatusNotDetermined) {
                    if (!request) return finish(Undecided);
                    [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound
                                          completionHandler:^(BOOL granted, NSError *error) {
                        finish(error ? Unavailable : (granted ? Allowed : Denied));
                    }];
                } else if (settings.authorizationStatus != UNAuthorizationStatusAuthorized ||
                           settings.alertSetting == UNNotificationSettingDisabled) {
                    finish(Denied);
                } else if (!heading) {
                    finish(Allowed);
                } else {
                    UNMutableNotificationContent *content = [UNMutableNotificationContent new];
                    content.title = heading;
                    content.body = message;
                    UNNotificationRequest *item = [UNNotificationRequest
                        requestWithIdentifier:NSUUID.UUID.UUIDString content:content trigger:nil];
                    [center addNotificationRequest:item withCompletionHandler:^(NSError *error) {
                        finish(error ? Unavailable : Allowed);
                    }];
                }
            }];
            dispatch_time_t deadline = dispatch_time(DISPATCH_TIME_NOW, (request ? 120 : 12) * NSEC_PER_SEC);
            return dispatch_semaphore_wait(semaphore, deadline) ? Unavailable : result;
        }
        return Unavailable;
    }
}

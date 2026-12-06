#include "serverdefine.h"
#undef _ENUM
#define _ENUM( id ) @@ id @@
SYS_BEGIN
#include "eventid_system.h"
CLI_BEGIN
#include "eventid_client.h"
SRV_BEGIN
#include "eventid_server.h"

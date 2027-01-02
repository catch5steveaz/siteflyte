Top Flight Aerial - photo processing kit
========================================

Turns a folder of drone photos into an orthomosaic, a DSM and a point cloud on a Windows PC,
in the site's own coordinate system, ready to upload to the portal.

1. Install ODX (free) from https://github.com/WebODM/ODX/releases/latest, in C:\ODX as it suggests.
2. On the portal, open the site's Manage page, click Process photos, mark the control points, and
   choose Save for processing. That puts topflight-job.json in the photo folder.
3. Drag the photo folder onto "Process photos.cmd". If Windows says it protected your PC, click
   More info, then Run anyway.
4. Results and an accuracy report appear in a folder named Results, inside the photo folder.

If it stops or the PC restarts, drag the folder on again: it carries on where it can.
A folder named _processing holds its working files and is removed when it finishes.

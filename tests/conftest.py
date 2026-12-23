"""Setup shared by every test in this folder."""

import os
import sys

# The backend imports its packages by their top-level names ("api", "core", ...).
# That works in the app because start.py and start.bat put the folder they live
# in on the path. A test that imports one of them needs the same.
PACKAGE_FOLDER = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "datation")
if PACKAGE_FOLDER not in sys.path:
    sys.path.insert(0, PACKAGE_FOLDER)

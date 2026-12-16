"""Export the existing handbook's restricted sections for a private Apps Script project."""
import argparse
import json
from pathlib import Path
import re
import subprocess

SECTIONS = {
    "contacts": "protectedContent",
    "shifts": "protectedShifts",
    "gah": "protectedGah",
    "freshconnect": "protectedFresh",
}

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("revision", help="Git revision containing the original volunteer_handbook.html")
args = parser.parse_args()
html = subprocess.check_output(
    ["git", "show", f"{args.revision}:volunteer_handbook.html"], text=True
)
content = {}
for section, element in SECTIONS.items():
    fragment = re.search(
        rf'<div class="protected-content" id="{element}">\n(.*?)\n    </div>\n  </div>',
        html,
        flags=re.DOTALL,
    )
    if not fragment:
        parser.error(f"Could not find the original {section} section")
    content[section] = fragment.group(1)
print("function qfpPrivateHandbook_() {\n  return " + json.dumps(content, indent=2) + ";\n}")
